/**
 * Tes tugas 4.2: penggerak perangkat virtual, memakai server sungguhan (tanpa port), database
 * di memori, dan jam tiruan. Tick dipanggil langsung, kecuali tes sambungan di akhir.
 */
import { JENDELA_MS } from "@iot/shared";
import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { bangunAplikasi } from "../aplikasi.js";
import { bukaBasisData } from "../db/basisdata.js";
import { buatRepositori, type Repositori } from "../db/repositori.js";
import { bacaKonfigurasi } from "../konfigurasi.js";
import { PenggerakVirtual, SELANG_TICK_MS, type OpsiPenggerak } from "./penggerak.js";

const AWAL = 1_800_000_000_000;
const SESI = "sesi0001";
const SLOT = JENDELA_MS / SELANG_TICK_MS;
const ids = (n: number) => Array.from({ length: n }, (_, i) => `virt${String(i).padStart(4, "0")}`);

const aplikasi: FastifyInstance[] = [];
afterEach(async () => {
  for (const a of aplikasi.splice(0)) await a.close();
});

async function siapkan(n = 40, opsiAplikasi: { penggerakVirtual?: boolean; jamNyata?: boolean } = {}) {
  const jam = { t: AWAL };
  const baca = opsiAplikasi.jamNyata ? Date.now : () => jam.t;
  const db = bukaBasisData(":memory:");
  const repo = buatRepositori(db);
  repo.buatSesi({ id: SESI, kode: "ABCDEF", judul: "Uji", dibuat_pada: baca() });
  if (n > 0) repo.tambahVirtual(SESI, ids(n), "virtual", baca());
  const app = bangunAplikasi({
    repo,
    konfigurasi: bacaKonfigurasi({ TEACHER_PASSWORD: "kata-sandi-uji-panjang" }),
    jam: baca,
    ...(opsiAplikasi.penggerakVirtual !== undefined ? { penggerakVirtual: opsiAplikasi.penggerakVirtual } : {}),
  });
  aplikasi.push(app);
  await app.ready();

  /** [waktu, id] tiap telemetri yang diserahkan penggerak ke broker */
  const terkirim: [number, string][] = [];
  const buatPenggerak = (ubah: Partial<OpsiPenggerak> = {}) =>
    new PenggerakVirtual({
      jam: () => jam.t,
      repo,
      mqtt: {
        virtualOnline: (s, daftar) => app.mqtt.virtualOnline(s, daftar),
        virtualOffline: (s, daftar) => app.mqtt.virtualOffline(s, daftar),
        terbitkanVirtual: (s, id, t) => {
          terkirim.push([jam.t, id]);
          return app.mqtt.terbitkanVirtual(s, id, t);
        },
      },
      ...ubah,
    });
  /** Majukan jam tiruan sambil memanggil tick tiap 100 ms. */
  const jalan = (p: PenggerakVirtual, ms: number) => {
    for (let i = 0; i < ms / SELANG_TICK_MS; i++) {
      p.tick();
      jam.t += SELANG_TICK_MS;
    }
  };
  const hitung = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
  return { app, db, repo, jam, terkirim, buatPenggerak, jalan, hitung };
}

const perTick = (terkirim: [number, string][]) => {
  const m = new Map<number, number>();
  for (const [t] of terkirim) m.set(t, (m.get(t) ?? 0) + 1);
  return [...m.values()];
};

describe("PenggerakVirtual", () => {
  it("perangkat virtual menjadi online lalu mengirim satu telemetri per 2 detik, tanpa penolakan", async () => {
    const env = await siapkan();
    env.jalan(env.buatPenggerak(), 30_000);

    expect(env.repo.hitungOnline(SESI, "virtual")).toBe(40);
    for (const id of ids(40)) {
      const kirim = env.terkirim.filter(([, i]) => i === id).map(([t]) => t);
      expect(kirim.length).toBeGreaterThanOrEqual(13);
      for (let i = 1; i < kirim.length; i++) expect(kirim[i]! - kirim[i - 1]!).toBe(JENDELA_MS);
      const k = env.app.mqtt.ingest.ambilKeadaan(id)!;
      expect(k.seqMaks).toBe(kirim.length - 1);
      expect(k.diterima).toBe(kirim.length);
      expect(k.hilang).toBe(0);
    }
    // Tidak ada penolakan, dan tidak ada baris peristiwa per perangkat (hanya ringkasan "gabung").
    expect(env.hitung("SELECT COUNT(*) AS n FROM peristiwa")).toBe(1);
  });

  it("waktu kirim disebar: tiap tick paling banyak 1/20 perangkat", async () => {
    const env = await siapkan();
    env.jalan(env.buatPenggerak(), 20_000);
    expect(Math.max(...perTick(env.terkirim))).toBe(40 / SLOT);
    expect(new Set(env.terkirim.map(([t]) => t % JENDELA_MS)).size).toBe(SLOT);
  });

  it("perangkat yang dibuat belakangan ikut bergerak dalam 1 detik + 2 jendela", async () => {
    const env = await siapkan(0);
    const p = env.buatPenggerak();
    env.jalan(p, 3000);
    expect(env.terkirim).toHaveLength(0);
    env.repo.tambahVirtual(SESI, ids(3), "virtual", env.jam.t);
    env.jalan(p, 1000 + 2 * JENDELA_MS);
    expect(new Set(env.terkirim.map(([, i]) => i)).size).toBe(3);
  });

  it("perangkat yang dihapus dan sesi yang diakhiri berhenti mengirim", async () => {
    const env = await siapkan();
    const p = env.buatPenggerak();
    env.jalan(p, 10_000);
    env.repo.hapusVirtual(SESI, env.jam.t);
    env.app.mqtt.lupakanVirtual(ids(40));
    env.jalan(p, 2000);
    env.terkirim.length = 0;
    env.jalan(p, 10_000);
    expect(env.terkirim).toHaveLength(0);

    env.repo.tambahVirtual(SESI, ["baru0001"], "virtual", env.jam.t);
    env.jalan(p, 10_000);
    expect(env.terkirim.length).toBeGreaterThan(0);
    env.repo.akhiriSesi(SESI, env.jam.t);
    env.app.mqtt.sesiBerakhir(SESI);
    env.jalan(p, 2000);
    env.terkirim.length = 0;
    env.jalan(p, 10_000);
    expect(env.terkirim).toHaveLength(0);
    expect(env.repo.hitungOnline(SESI, "virtual")).toBe(0);
    expect(env.hitung("SELECT COUNT(*) AS n FROM peristiwa WHERE jenis LIKE 'tolak%'")).toBe(0);
  });

  it("setelah server restart, perangkat virtual sesi aktif online dan bergerak lagi", async () => {
    const env = await siapkan(5);
    env.jalan(env.buatPenggerak(), 10_000);
    env.repo.offlinkanSemua(); // yang dikerjakan broker saat menyala
    for (const id of ids(5)) env.app.mqtt.ingest.lupakanPerangkat(id);
    env.terkirim.length = 0;

    env.jalan(env.buatPenggerak(), 10_000);
    expect(env.repo.hitungOnline(SESI, "virtual")).toBe(5);
    expect(new Set(env.terkirim.map(([, i]) => i)).size).toBe(5);
    expect(env.hitung("SELECT COUNT(*) AS n FROM peristiwa WHERE jenis LIKE 'tolak%'")).toBe(0);
  });

  it("setelah tersendat 61 detik tidak ada ledakan kiriman dan sebarannya tetap", async () => {
    const env = await siapkan();
    const p = env.buatPenggerak();
    env.jalan(p, 10_000);
    env.jam.t += 61_000;
    env.terkirim.length = 0;
    env.jalan(p, 10_000);
    expect(Math.max(...perTick(env.terkirim))).toBe(40 / SLOT);
    expect(env.terkirim.length).toBeGreaterThanOrEqual(40 * 4);
    expect(env.terkirim.length).toBeLessThanOrEqual(40 * 5);
  });

  it("jam server mundur 1 jam: kiriman berlanjut dalam 1 jendela", async () => {
    const env = await siapkan(5);
    const p = env.buatPenggerak();
    env.jalan(p, 10_000);
    env.jam.t -= 3_600_000;
    env.terkirim.length = 0;
    env.jalan(p, 10_000);
    expect(new Set(env.terkirim.map(([, i]) => i)).size).toBe(5);
    expect(env.terkirim.length).toBeGreaterThanOrEqual(5 * 3);
  });

  it("perangkat yang ditolak ingest dihentikan, tidak dikirim terus-menerus", async () => {
    const env = await siapkan(2);
    let panggilan = 0;
    const galat: string[] = [];
    const p = env.buatPenggerak({
      mqtt: {
        virtualOnline: () => 1,
        virtualOffline: () => 1,
        terbitkanVirtual: (_s, id) => {
          if (id !== "virt0000") return { ok: true };
          panggilan++;
          return { ok: false, alasan: "pesan" };
        },
      },
      padaGalat: (_g, pesan) => galat.push(pesan),
    });
    env.jalan(p, 20_000);
    expect(panggilan).toBe(1);
    expect(galat).toHaveLength(1);
  });

  it("galat tak terduga pada satu perangkat tidak menghentikan yang lain; log diredam", async () => {
    const env = await siapkan(2);
    let sehat = 0;
    const galat: string[] = [];
    const p = env.buatPenggerak({
      mqtt: {
        virtualOnline: () => 1,
        virtualOffline: () => 1,
        terbitkanVirtual: (_s, id) => {
          if (id === "virt0000") throw new Error("rusak");
          sehat++;
          return { ok: true };
        },
      },
      padaGalat: (_g, pesan) => galat.push(pesan),
    });
    expect(() => env.jalan(p, 20_000)).not.toThrow();
    expect(sehat).toBeGreaterThanOrEqual(8);
    expect(galat).toHaveLength(1);
  });

  it("virtualOnline yang gagal dicoba lagi; sebelum berhasil tidak ada kiriman", async () => {
    const env = await siapkan(2);
    let siap = false;
    let kiriman = 0;
    const p = env.buatPenggerak({
      mqtt: {
        virtualOnline: () => (siap ? 1 : 0),
        virtualOffline: () => 1,
        terbitkanVirtual: () => {
          kiriman++;
          return { ok: true };
        },
      },
    });
    env.jalan(p, 10_000);
    expect(kiriman).toBe(0);
    siap = true;
    env.jalan(p, 10_000);
    expect(kiriman).toBeGreaterThan(0);
  });

  it("transaksi database gagal: dilaporkan, dibatalkan di ingest, lalu dicoba lagi", async () => {
    const env = await siapkan(2);
    let gagalkan = true;
    const repo: Repositori = {
      ...env.repo,
      dalamTransaksi: (kerja) => {
        env.repo.dalamTransaksi(() => {
          kerja();
          if (gagalkan) throw new Error("commit gagal");
        });
      },
    };
    const galat: string[] = [];
    const p = env.buatPenggerak({ repo, padaGalat: (_g, pesan) => galat.push(pesan) });
    env.jalan(p, 3000);
    expect(env.terkirim).toHaveLength(0);
    expect(env.repo.hitungOnline(SESI, "virtual")).toBe(0);
    expect(galat).toHaveLength(1);
    gagalkan = false;
    env.jalan(p, 5000);
    expect(env.repo.hitungOnline(SESI, "virtual")).toBe(2);
    expect(env.terkirim.length).toBeGreaterThan(0);
  });
});

describe("sambungan ke aplikasi", () => {
  const tidur = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it("penggerakVirtual: true menjalankan timer sendiri, dan berhenti saat aplikasi ditutup", async () => {
    const env = await siapkan(3, { penggerakVirtual: true, jamNyata: true });
    await tidur(600);
    expect(env.repo.hitungOnline(SESI, "virtual")).toBe(3);
    await env.app.close();
    aplikasi.length = 0;
  });

  it("bawaan: penggerak mati", async () => {
    const env = await siapkan(3, { jamNyata: true });
    await tidur(600);
    expect(env.repo.hitungOnline(SESI, "virtual")).toBe(0);
  });
});

describe("perbaikan review 4.5", () => {
  it("P1+P3: perangkat yang ditolak diturunkan dari online di database, dan log memuat jumlahnya", async () => {
    const env = await siapkan(2);
    const galat: string[] = [];
    const p = env.buatPenggerak({
      mqtt: {
        virtualOnline: (s, d) => env.app.mqtt.virtualOnline(s, d),
        virtualOffline: (s, d) => env.app.mqtt.virtualOffline(s, d),
        terbitkanVirtual: (s, id, t) =>
          id === "virt0000" ? { ok: false, alasan: "pesan" } : env.app.mqtt.terbitkanVirtual(s, id, t),
      },
      padaGalat: (_g, pesan) => galat.push(pesan),
    });
    env.jalan(p, 5000);
    expect(env.repo.hitungOnline(SESI, "virtual")).toBe(1); // virt0000 turun, virt0001 tetap online
    expect(galat).toHaveLength(1);
    expect(galat[0]).toContain("perangkat dihentikan");
    expect(galat[0]).toContain("(1 perangkat dihentikan)");
  });

  it("P2: galat membaca satu sesi tidak menghentikan sesi lain, dan tidak ada perangkat yang dilupakan", async () => {
    const env = await siapkan(2);
    // Database hanya mengizinkan satu sesi aktif; dua sesi disimulasikan lewat repositori tiruan.
    const sesi = env.repo.daftarSesiAktif();
    const rusak = { ...sesi[0]!, id: "sesi0002" };
    const galat: string[] = [];
    const repo: Repositori = {
      ...env.repo,
      daftarSesiAktif: () => [rusak, ...sesi], // sesi yang rusak dibaca lebih dulu
      idVirtualAktif: (sesiId) => {
        if (sesiId === "sesi0002") throw new Error("database sibuk");
        return env.repo.idVirtualAktif(sesiId);
      },
    };
    const p = env.buatPenggerak({ repo, padaGalat: (_g, pesan) => galat.push(pesan) });
    expect(() => env.jalan(p, 6000)).not.toThrow();
    expect(env.terkirim.filter(([, id]) => id.startsWith("virt")).length).toBeGreaterThan(0);
    expect(galat).toHaveLength(1);
    expect(galat[0]).toContain("baca daftar perangkat gagal");
  });
});
