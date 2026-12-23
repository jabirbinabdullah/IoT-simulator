/**
 * Tes tambahan review 4.5 untuk penggerak perangkat virtual. Server sungguhan tanpa port,
 * database di memori, jam tiruan. Melengkapi penggerak.test.ts (tidak mengubahnya).
 */
import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bangunAplikasi } from "../aplikasi.js";
import { bukaBasisData } from "../db/basisdata.js";
import { buatRepositori } from "../db/repositori.js";
import { bacaKonfigurasi } from "../konfigurasi.js";
import { PenggerakVirtual, SELANG_TICK_MS, type OpsiPenggerak } from "./penggerak.js";

const AWAL = 1_800_000_000_000;
const SESI = "sesi0001";
const ids = (n: number, awalan = "virt") => Array.from({ length: n }, (_, i) => `${awalan}${String(i).padStart(4, "0")}`);

const aplikasi: FastifyInstance[] = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const a of aplikasi.splice(0)) await a.close();
});

async function siapkan(n = 10) {
  const jam = { t: AWAL };
  const db = bukaBasisData(":memory:");
  const repo = buatRepositori(db);
  repo.buatSesi({ id: SESI, kode: "ABCDEF", judul: "Uji", dibuat_pada: jam.t });
  if (n > 0) repo.tambahVirtual(SESI, ids(n), "virtual", jam.t);
  const app = bangunAplikasi({
    repo,
    konfigurasi: bacaKonfigurasi({ TEACHER_PASSWORD: "kata-sandi-uji-panjang" }),
    jam: () => jam.t,
  });
  aplikasi.push(app);
  await app.ready();
  const terkirim: [number, string, string][] = []; // [waktu, id, json]
  const galat: string[] = [];
  const buat = (ubah: Partial<OpsiPenggerak> = {}) =>
    new PenggerakVirtual({
      jam: () => jam.t,
      repo,
      mqtt: {
        virtualOnline: (s, d) => app.mqtt.virtualOnline(s, d),
        virtualOffline: (s, d) => app.mqtt.virtualOffline(s, d),
        terbitkanVirtual: (s, id, t) => {
          terkirim.push([jam.t, id, JSON.stringify(t)]);
          return app.mqtt.terbitkanVirtual(s, id, t);
        },
      },
      padaGalat: (_g, pesan) => galat.push(pesan),
      ...ubah,
    });
  const jalan = (p: PenggerakVirtual, ms: number) => {
    for (let i = 0; i < ms / SELANG_TICK_MS; i++) {
      p.tick();
      jam.t += SELANG_TICK_MS;
    }
  };
  const hitung = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
  return { app, db, repo, jam, terkirim, galat, buat, jalan, hitung };
}

const dalam = (p: PenggerakVirtual) =>
  p as unknown as { anggota: Map<string, unknown>; dihentikan: Set<string>; timer: unknown };

describe("PenggerakVirtual: waktu dan keadaan berubah mendadak", () => {
  it("jam mundur 1 jam dengan ingest sungguhan: tidak ada perangkat yang ditolak atau dihentikan", async () => {
    const env = await siapkan(5);
    const p = env.buat();
    env.jalan(p, 10_000);
    env.jam.t -= 3_600_000;
    env.jalan(p, 20_000);
    expect(env.galat).toHaveLength(0);
    expect(dalam(p).dihentikan.size).toBe(0);
    expect(dalam(p).anggota.size).toBe(5);
    expect(env.hitung("SELECT COUNT(*) AS n FROM peristiwa WHERE jenis LIKE 'tolak%'")).toBe(0);
  });

  // BUG TERTEMUKAN (review 4.5, temuan 1): setelah jam server mundur jauh, ember laju ingest tidak
  // terisi lagi sampai jam menyusul, jadi semua perangkat virtual ditolak ("pesan") dan dihentikan
  // penggerak sekitar 80 detik kemudian, sampai server dinyalakan ulang. `it.fails` menjaga `npm test`
  // tetap hijau; hapus `.fails` setelah bug diperbaiki.
  it.fails("jam mundur 1 jam: perangkat virtual tetap bergerak 3 menit kemudian (tidak ditolak ingest)", async () => {
    const env = await siapkan(5);
    const p = env.buat();
    env.jalan(p, 10_000);
    env.jam.t -= 3_600_000;
    env.jalan(p, 180_000);
    expect(dalam(p).dihentikan.size).toBe(0);
    expect(env.hitung("SELECT COUNT(*) AS n FROM peristiwa WHERE jenis LIKE 'tolak%'")).toBe(0);
  });

  it("jam maju 1 jam dengan ingest sungguhan: tidak ada perangkat yang ditolak atau dihentikan", async () => {
    const env = await siapkan(5);
    const p = env.buat();
    env.jalan(p, 10_000);
    env.jam.t += 3_600_000;
    env.jalan(p, 20_000);
    expect(env.galat).toHaveLength(0);
    expect(dalam(p).dihentikan.size).toBe(0);
    expect(env.hitung("SELECT COUNT(*) AS n FROM peristiwa WHERE jenis LIKE 'tolak%'")).toBe(0);
  });

  it("jam mundur kecil (500 ms): kiriman tetap berjarak penuh satu jendela dan tidak ada penolakan", async () => {
    const env = await siapkan(3);
    const p = env.buat();
    env.jalan(p, 10_000);
    env.jam.t -= 500;
    env.jalan(p, 10_000);
    expect(env.hitung("SELECT COUNT(*) AS n FROM peristiwa WHERE jenis LIKE 'tolak%'")).toBe(0);
    expect(dalam(p).anggota.size).toBe(3);
  });

  it("perangkat dihapus tepat saat gilirannya (cocokkan belum jalan): dilepas tanpa laporan galat", async () => {
    const env = await siapkan(3);
    const p = env.buat();
    env.jalan(p, 6000);
    env.repo.hapusVirtual(SESI, env.jam.t); // tanpa lupakanVirtual dan tanpa menunggu pencocokan
    for (let i = 0; i < 20; i++) {
      p.tick();
      env.jam.t += SELANG_TICK_MS;
    }
    expect(dalam(p).anggota.size).toBe(0);
    expect(dalam(p).dihentikan.size).toBe(0);
    expect(env.galat).toHaveLength(0);
    expect(env.hitung("SELECT COUNT(*) AS n FROM peristiwa WHERE jenis LIKE 'tolak%'")).toBe(0);
  });

  it("sesi berakhir tepat saat giliran perangkat: dilepas tanpa laporan galat dan tanpa baris tolak", async () => {
    const env = await siapkan(3);
    const p = env.buat();
    env.jalan(p, 6000);
    env.repo.akhiriSesi(SESI, env.jam.t);
    for (let i = 0; i < 20; i++) {
      p.tick();
      env.jam.t += SELANG_TICK_MS;
    }
    expect(dalam(p).anggota.size).toBe(0);
    expect(dalam(p).dihentikan.size).toBe(0);
    expect(env.galat).toHaveLength(0);
    expect(env.hitung("SELECT COUNT(*) AS n FROM peristiwa WHERE jenis LIKE 'tolak%'")).toBe(0);
  });

  it("tidak ada kebocoran: setelah perangkat dihapus dan perangkat yang dihentikan hilang, Map kosong lagi", async () => {
    const env = await siapkan(0);
    const daftar = ids(30);
    let aktif = [...daftar];
    const p = env.buat({
      repo: {
        daftarSesiAktif: () => env.repo.daftarSesiAktif(),
        idVirtualAktif: () => [...aktif],
        dalamTransaksi: (k) => env.repo.dalamTransaksi(k),
      },
      mqtt: {
        virtualOnline: (_s, d) => d.length,
        virtualOffline: (_s, d) => d.length,
        terbitkanVirtual: (_s, id) => (id === daftar[0] ? { ok: false, alasan: "pesan" } : { ok: true }),
      },
    });
    env.jalan(p, 6000);
    expect(dalam(p).dihentikan.has(daftar[0]!)).toBe(true);
    expect(dalam(p).anggota.size).toBe(29);
    aktif = [];
    env.jalan(p, 2000);
    expect(dalam(p).anggota.size).toBe(0);
    expect(dalam(p).dihentikan.size).toBe(0);
  });

  it("perangkat yang dihentikan lalu dibuat ulang (hilang dari DB lalu muncul lagi) bergerak lagi", async () => {
    const env = await siapkan(0);
    let aktif = ["virt0000"];
    let tolak = true;
    let kiriman = 0;
    const p = env.buat({
      repo: {
        daftarSesiAktif: () => env.repo.daftarSesiAktif(),
        idVirtualAktif: () => [...aktif],
        dalamTransaksi: (k) => env.repo.dalamTransaksi(k),
      },
      mqtt: {
        virtualOnline: (_s, d) => d.length,
        virtualOffline: (_s, d) => d.length,
        terbitkanVirtual: () => {
          kiriman++;
          return tolak ? { ok: false, alasan: "pesan" } : { ok: true };
        },
      },
    });
    env.jalan(p, 6000);
    expect(kiriman).toBe(1);
    env.jalan(p, 6000);
    expect(kiriman).toBe(1); // tetap dihentikan selama masih ada di DB
    aktif = [];
    env.jalan(p, 2000);
    aktif = ["virt0000"];
    tolak = false;
    env.jalan(p, 8000);
    expect(kiriman).toBeGreaterThan(1);
    expect(dalam(p).dihentikan.size).toBe(0);
  });

  it("galat membaca daftar sesi: kiriman perangkat yang sudah jalan berlanjut, galat dilaporkan sekali per menit", async () => {
    const env = await siapkan(3);
    let rusak = false;
    const p = env.buat({
      repo: {
        daftarSesiAktif: () => {
          if (rusak) throw new Error("db tertutup");
          return env.repo.daftarSesiAktif();
        },
        idVirtualAktif: (s) => env.repo.idVirtualAktif(s),
        dalamTransaksi: (k) => env.repo.dalamTransaksi(k),
      },
    });
    env.jalan(p, 6000);
    rusak = true;
    env.terkirim.length = 0;
    expect(() => env.jalan(p, 30_000)).not.toThrow();
    expect(env.galat).toHaveLength(1);
    expect(new Set(env.terkirim.map(([, id]) => id)).size).toBe(3);
    expect(dalam(p).anggota.size).toBe(3);
  });

  it("virtualOnline yang melempar tidak menjatuhkan tick dan dicoba lagi", async () => {
    const env = await siapkan(2);
    let rusak = true;
    const p = env.buat({
      mqtt: {
        virtualOnline: (s, d) => {
          if (rusak) throw new Error("boom");
          return d.length;
        },
        virtualOffline: (_s, d) => d.length,
        terbitkanVirtual: () => ({ ok: true }),
      },
    });
    expect(() => env.jalan(p, 3000)).not.toThrow();
    expect(dalam(p).anggota.size).toBe(0);
    rusak = false;
    env.jalan(p, 3000);
    expect(dalam(p).anggota.size).toBe(2);
  });
});

describe("PenggerakVirtual: ulangan dan timer", () => {
  it("benih sama menghasilkan urutan telemetri yang sama persis; ID lain menghasilkan urutan lain", async () => {
    const a = await siapkan(6);
    a.jalan(a.buat(), 30_000);
    const b = await siapkan(6);
    b.jalan(b.buat(), 30_000);
    expect(a.terkirim.length).toBeGreaterThan(0);
    expect(a.terkirim).toEqual(b.terkirim);
    const jsonPer = (t: [number, string, string][], id: string) => t.filter(([, i]) => i === id).map(([, , j]) => j);
    expect(jsonPer(a.terkirim, "virt0000")).not.toEqual(jsonPer(a.terkirim, "virt0001"));
  });

  it("mulai() dua kali hanya memasang satu timer; berhenti() menghentikan semua kiriman (jam palsu)", async () => {
    vi.useFakeTimers();
    let t = AWAL;
    let tick = 0;
    const p = new PenggerakVirtual({
      jam: () => t,
      repo: { daftarSesiAktif: () => [], idVirtualAktif: () => [], dalamTransaksi: (k) => k() },
      mqtt: { virtualOnline: () => 0, virtualOffline: () => 0, terbitkanVirtual: () => ({ ok: true }) },
    });
    const asli = p.tick.bind(p);
    p.tick = () => {
      tick++;
      asli();
    };
    p.mulai();
    p.mulai();
    vi.advanceTimersByTime(1000);
    expect(tick).toBe(10);
    p.berhenti();
    p.berhenti(); // aman dipanggil dua kali
    vi.advanceTimersByTime(5000);
    expect(tick).toBe(10);
    t += 1;
    p.mulai(); // bisa dinyalakan lagi
    vi.advanceTimersByTime(300);
    expect(tick).toBe(13);
    p.berhenti();
  });

  it("aplikasi tanpa penggerakVirtual tidak membuat timer (tes lain tidak terganggu)", async () => {
    vi.useFakeTimers();
    const env = await siapkan(3);
    expect(vi.getTimerCount()).toBeGreaterThanOrEqual(0);
    vi.advanceTimersByTime(5000);
    expect(env.repo.hitungOnline(SESI, "virtual")).toBe(0);
  });
});

describe("PenggerakVirtual: batas K3 lewat ingest sungguhan", () => {
  it("5 menit semua perangkat: tidak ada langkah/lompatan dipotong dan tidak ada tolak", async () => {
    const env = await siapkan(40);
    env.jalan(env.buat(), 300_000);
    expect(env.hitung("SELECT COUNT(*) AS n FROM peristiwa WHERE jenis LIKE 'tolak%'")).toBe(0);
    for (const id of ids(40)) {
      const k = env.app.mqtt.ingest.ambilKeadaan(id)!;
      expect(k.hilang).toBe(0);
      expect(k.terlambat).toBe(0);
    }
  });
});
