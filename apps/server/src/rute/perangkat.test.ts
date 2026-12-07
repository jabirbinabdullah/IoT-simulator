/**
 * Tes daftar perangkat panel dosen (tugas 3.9e, P9 + Q1–Q5).
 * Bagian 1: fungsi murni susunDaftarPerangkat / persenHilang.
 * Bagian 2: rute GET /api/dosen/sesi/{id}/perangkat lewat aplikasi utuh (ingest asli).
 */
import type { FastifyInstance } from "fastify";
import { skemaDaftarPerangkatJawaban, type DaftarPerangkatJawaban } from "@iot/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bangunAplikasi } from "../aplikasi.js";
import { bukaBasisData } from "../db/basisdata.js";
import { buatRepositori, type BarisPerangkat, type BarisSesi, type Repositori } from "../db/repositori.js";
import type { KeadaanPerangkat } from "../ingest/layanan-ingest.js";
import { bacaKonfigurasi } from "../konfigurasi.js";
import { StatusJoin } from "../status-join.js";
import { persenHilang, susunDaftarPerangkat } from "./perangkat.js";

const SANDI = "kata-sandi-dosen-kuat";
const ORIGIN_LOKAL = "http://localhost:3000";
const AWAL = 1_764_480_000_000;
/** token_hash palsu yang mudah dicari di badan jawaban */
const HASH_RAHASIA = "f".repeat(20) + "hashrahasia" + "0".repeat(33);

// ---------------------------------------------------------------------------
// Bagian 1: fungsi murni
// ---------------------------------------------------------------------------

const sesiAktif: BarisSesi = {
  id: "sesi0001",
  kode: "ABC234",
  judul: "Kelas",
  status: "aktif",
  dibuat_pada: AWAL,
  selesai_pada: null,
};

const baris = (o: Partial<BarisPerangkat> = {}): BarisPerangkat => ({
  id: "hp000001",
  sesi_id: "sesi0001",
  nama_panggilan: "Rina",
  nama_kerangka: "rina",
  jenis: "hp",
  platform: "android",
  token_hash: HASH_RAHASIA,
  bergabung_pada: AWAL,
  terakhir_terlihat: AWAL + 5000,
  status: "online",
  dicabut_pada: null,
  ...o,
});

const keadaan = (o: Partial<KeadaanPerangkat> = {}): KeadaanPerangkat => ({
  sesiId: "sesi0001",
  status: "online",
  seqMaks: 10,
  offsetJamMs: 0,
  langkahTotal: 412,
  lompatanTotal: 3,
  izinLangkah: 0,
  izinLompatan: 0,
  izinWaktu: 0,
  aktivitasTerakhir: "jalan",
  telemetriTerakhir: AWAL,
  hilang: 1,
  terlambat: 0,
  diterima: 7,
  latensiTerakhirMs: 90,
  latensiRiwayat: [80, 120, 85],
  ...o,
});

describe("persenHilang", () => {
  it("null bila belum ada pesan; dua desimal; dibatasi 0–100", () => {
    expect(persenHilang({ diterima: 0, hilang: 0 })).toBeNull();
    expect(persenHilang({ diterima: 2, hilang: 1 })).toBe(33.33);
    expect(persenHilang({ diterima: 0, hilang: 5 })).toBe(100);
    expect(persenHilang({ diterima: 5, hilang: 0 })).toBe(0);
  });
});

describe("susunDaftarPerangkat", () => {
  it("menyalin kolom daftar putih dan angka langsung dari memori", () => {
    const j = susunDaftarPerangkat(sesiAktif, [baris()], () => keadaan());
    expect(skemaDaftarPerangkatJawaban.safeParse(j).success).toBe(true);
    expect(j.devices).toEqual([
      {
        device_id: "hp000001",
        nickname: "Rina",
        kind: "hp",
        platform: "android",
        status: "online",
        joined_at: AWAL,
        last_seen: AWAL + 5000,
        removed_at: null,
        activity: "jalan",
        steps: 412,
        jumps: 3,
        loss_pct: 12.5,
        latency_ms: 85,
      },
    ]);
    expect(j.counts).toEqual({ hp: 1, hp_online: 1, hp_removed: 0, virtual: 0, virtual_online: 0 });
    expect(JSON.stringify(j)).not.toContain("hashrahasia");
    expect(JSON.stringify(j)).not.toContain("kerangka");
  });

  it("tanpa keadaan di memori: angka langsung null", () => {
    const j = susunDaftarPerangkat(sesiAktif, [baris()], () => undefined);
    const d = j.devices[0]!;
    expect([d.activity, d.steps, d.jumps, d.loss_pct, d.latency_ms]).toEqual([null, null, null, null, null]);
  });

  it("latensi tanpa riwayat → null; median genap dibulatkan", () => {
    const tanpa = susunDaftarPerangkat(sesiAktif, [baris()], () => keadaan({ latensiRiwayat: [] }));
    expect(tanpa.devices[0]!.latency_ms).toBeNull();
    const genap = susunDaftarPerangkat(sesiAktif, [baris()], () => keadaan({ latensiRiwayat: [10, 13] }));
    expect(genap.devices[0]!.latency_ms).toBe(12);
  });

  it("keadaan milik sesi lain tidak dipakai", () => {
    const j = susunDaftarPerangkat(sesiAktif, [baris()], () => keadaan({ sesiId: "sesilain1" }));
    expect(j.devices[0]!.steps).toBeNull();
  });

  it("Q2: HP dikeluarkan tetap tampil, offline, tanpa angka memori; virtual dihapus tidak tampil", () => {
    const j = susunDaftarPerangkat(
      sesiAktif,
      [
        baris({ dicabut_pada: AWAL + 9, status: "online" }),
        baris({ id: "virt0001", nama_panggilan: "sim-0001", jenis: "virtual", platform: "sim", dicabut_pada: AWAL + 9 }),
        baris({ id: "virt0002", nama_panggilan: "sim-0002", jenis: "virtual", platform: "sim", status: "offline" }),
      ],
      () => keadaan(),
    );
    expect(j.devices.map((d) => d.device_id)).toEqual(["hp000001", "virt0002"]);
    expect(j.devices[0]).toMatchObject({ status: "offline", removed_at: AWAL + 9, steps: null, activity: null });
    expect(j.counts).toEqual({ hp: 0, hp_online: 0, hp_removed: 1, virtual: 1, virtual_online: 0 });
  });

  it("Q5: sesi selesai → semua offline dan tanpa angka memori", () => {
    const selesai: BarisSesi = { ...sesiAktif, status: "selesai", selesai_pada: AWAL + 1 };
    const j = susunDaftarPerangkat(selesai, [baris({ status: "latar" })], () => keadaan());
    expect(j.status).toBe("selesai");
    expect(j.devices[0]).toMatchObject({ status: "offline", steps: null });
    expect(j.counts.hp_online).toBe(0);
  });

  it("status latar dihitung online (bukan offline)", () => {
    const j = susunDaftarPerangkat(sesiAktif, [baris({ status: "latar" })], () => undefined);
    expect(j.devices[0]!.status).toBe("latar");
    expect(j.counts.hp_online).toBe(1);
  });
});

describe("susunDaftarPerangkat: kasus batas tambahan", () => {
  it("daftar baris kosong → jawaban kosong dengan hitungan nol", () => {
    const j = susunDaftarPerangkat(sesiAktif, [], () => keadaan());
    expect(j).toEqual({
      session_id: "sesi0001",
      status: "aktif",
      counts: { hp: 0, hp_online: 0, hp_removed: 0, virtual: 0, virtual_online: 0 },
      devices: [],
    });
  });

  it("urutan baris dari repositori dipertahankan (tidak diurutkan ulang)", () => {
    const j = susunDaftarPerangkat(
      sesiAktif,
      [baris({ id: "hp000009", bergabung_pada: AWAL + 9 }), baris({ id: "hp000001", bergabung_pada: AWAL + 1 })],
      () => undefined,
    );
    expect(j.devices.map((d) => d.device_id)).toEqual(["hp000009", "hp000001"]);
  });

  it("kolom jawaban persis daftar putih (tanpa token_hash, kerangka, baterai, sesi_id)", () => {
    const j = susunDaftarPerangkat(sesiAktif, [baris()], () => keadaan());
    expect(Object.keys(j.devices[0]!).sort()).toEqual(
      [
        "activity", "device_id", "joined_at", "jumps", "kind", "last_seen", "latency_ms",
        "loss_pct", "nickname", "platform", "removed_at", "status", "steps",
      ].sort(),
    );
    expect(Object.keys(j).sort()).toEqual(["counts", "devices", "session_id", "status"]);
  });

  it("baris masukan tidak diubah", () => {
    const b = baris();
    const salinan = structuredClone(b);
    susunDaftarPerangkat(sesiAktif, [b], () => keadaan());
    expect(b).toEqual(salinan);
  });

  it("virtual aktif dengan keadaan memori ikut mendapat angka langsung", () => {
    const j = susunDaftarPerangkat(
      sesiAktif,
      [baris({ id: "virt0001", jenis: "virtual", platform: "sim", nama_panggilan: "sim-0001", status: "online" })],
      () => keadaan({ aktivitasTerakhir: "lari", langkahTotal: 50 }),
    );
    expect(j.devices[0]).toMatchObject({ kind: "virtual", activity: "lari", steps: 50, status: "online" });
    expect(j.counts).toEqual({ hp: 0, hp_online: 0, hp_removed: 0, virtual: 1, virtual_online: 1 });
  });

  it("virtual latar dihitung virtual_online; virtual offline tidak", () => {
    const v = (id: string, status: "online" | "offline" | "latar") =>
      baris({ id, jenis: "virtual", platform: "sim", status });
    const j = susunDaftarPerangkat(sesiAktif, [v("virt0001", "latar"), v("virt0002", "offline"), v("virt0003", "online")], () => undefined);
    expect(j.counts).toMatchObject({ virtual: 3, virtual_online: 2 });
  });

  it("HP dikeluarkan berstatus latar tidak masuk hp maupun hp_online; hanya hp_removed", () => {
    const j = susunDaftarPerangkat(
      sesiAktif,
      [baris({ status: "latar", dicabut_pada: AWAL + 1 }), baris({ id: "hp000002", status: "offline" })],
      () => keadaan(),
    );
    expect(j.counts).toEqual({ hp: 1, hp_online: 0, hp_removed: 1, virtual: 0, virtual_online: 0 });
  });

  it("sesi selesai: virtual tetap dihitung tapi tidak ada yang online; virtual dihapus tetap tidak tampil", () => {
    const selesai: BarisSesi = { ...sesiAktif, status: "selesai", selesai_pada: AWAL + 1 };
    const j = susunDaftarPerangkat(
      selesai,
      [
        baris({ id: "virt0001", jenis: "virtual", platform: "sim", status: "online" }),
        baris({ id: "virt0002", jenis: "virtual", platform: "sim", dicabut_pada: AWAL }),
        baris({ id: "hp000001", dicabut_pada: AWAL }),
      ],
      () => keadaan(),
    );
    expect(j.devices.map((d) => d.device_id)).toEqual(["virt0001", "hp000001"]);
    expect(j.counts).toEqual({ hp: 0, hp_online: 0, hp_removed: 1, virtual: 1, virtual_online: 0 });
    expect(j.devices.every((d) => d.status === "offline" && d.steps === null)).toBe(true);
  });

  it("keadaan hanya ditanyakan dengan id perangkat sendiri; tidak ditanyakan untuk yang dikeluarkan/dihapus/sesi selesai", () => {
    const tanya = vi.fn<(id: string) => KeadaanPerangkat | undefined>(() => keadaan());
    susunDaftarPerangkat(
      sesiAktif,
      [
        baris({ id: "hp000001" }),
        baris({ id: "hp000002", dicabut_pada: AWAL }),
        baris({ id: "virt0001", jenis: "virtual", platform: "sim", dicabut_pada: AWAL }),
      ],
      tanya,
    );
    expect(tanya.mock.calls.map((c) => c[0])).toEqual(["hp000001"]);
    const tanya2 = vi.fn<(id: string) => KeadaanPerangkat | undefined>(() => keadaan());
    susunDaftarPerangkat({ ...sesiAktif, status: "selesai" }, [baris()], tanya2);
    expect(tanya2).not.toHaveBeenCalled();
  });

  it("keadaan sesi lain ditolak juga untuk virtual; status DB tetap dipakai", () => {
    const j = susunDaftarPerangkat(
      sesiAktif,
      [baris({ id: "virt0001", jenis: "virtual", platform: "sim", status: "online" })],
      () => keadaan({ sesiId: "sesilain1" }),
    );
    expect(j.devices[0]).toMatchObject({ status: "online", steps: null, jumps: null, activity: null, loss_pct: null, latency_ms: null });
  });

  it("keadaan ada tapi belum ada pesan: langkah 0, loss_pct null, aktivitas null", () => {
    const j = susunDaftarPerangkat(
      sesiAktif,
      [baris()],
      () => keadaan({ langkahTotal: 0, lompatanTotal: 0, diterima: 0, hilang: 0, aktivitasTerakhir: null, latensiRiwayat: [] }),
    );
    expect(j.devices[0]).toMatchObject({ steps: 0, jumps: 0, loss_pct: null, activity: null, latency_ms: null });
  });

  it("latensi: ganjil → nilai tengah; .5 dibulatkan ke atas; satu elemen apa adanya", () => {
    const lat = (r: number[]) =>
      susunDaftarPerangkat(sesiAktif, [baris()], () => keadaan({ latensiRiwayat: r })).devices[0]!.latency_ms;
    expect(lat([300, 10, 50])).toBe(50);
    expect(lat([10, 15])).toBe(13);
    expect(lat([0])).toBe(0);
    expect(lat([77])).toBe(77);
  });

  it("loss_pct 100 bila semua hilang dan dibulatkan dua desimal", () => {
    const l = (diterima: number, hilang: number) =>
      susunDaftarPerangkat(sesiAktif, [baris()], () => keadaan({ diterima, hilang })).devices[0]!.loss_pct;
    expect(l(0, 4)).toBe(100);
    expect(l(1, 2)).toBe(66.67);
    expect(l(9, 0)).toBe(0);
  });
});

describe("persenHilang: batas tambahan", () => {
  it("nilai negatif atau melampaui dibatasi ke 0–100; hasil selalu dua desimal", () => {
    expect(persenHilang({ diterima: 10, hilang: -5 })).toBe(0);
    expect(persenHilang({ diterima: -3, hilang: 5 })).toBe(100);
    expect(persenHilang({ diterima: 1, hilang: 999 })).toBe(99.9);
    expect(persenHilang({ diterima: 999, hilang: 1 })).toBe(0.1);
  });
});

// ---------------------------------------------------------------------------
// Bagian 2: rute lewat aplikasi utuh
// ---------------------------------------------------------------------------

let app: FastifyInstance;
afterEach(async () => {
  await app?.close();
});

async function siapkan() {
  const jam = { t: AWAL };
  const repo = buatRepositori(bukaBasisData(":memory:"));
  app = bangunAplikasi({
    repo,
    konfigurasi: bacaKonfigurasi({ TEACHER_PASSWORD: SANDI }),
    jam: () => jam.t,
    statusJoin: new StatusJoin(),
    siaranSesiBerakhir: () => {},
  });
  const login = await app.inject({
    method: "POST",
    url: "/api/dosen/login",
    remoteAddress: "127.0.0.1",
    headers: { origin: ORIGIN_LOKAL },
    payload: { password: SANDI },
  });
  expect(login.statusCode).toBe(204);
  const c = login.cookies.find((x) => x.name === "dosen")!;
  repo.buatSesi({ id: "sesi0001", kode: "ABC234", judul: "Kelas", dibuat_pada: AWAL });
  return { jam, repo, cookie: `dosen=${c.value}` };
}

const tambahHp = (repo: Repositori, id: string, nama: string, bergabung: number) =>
  repo.tambahPerangkat({
    id,
    sesi_id: "sesi0001",
    nama_panggilan: nama,
    jenis: "hp",
    platform: "ios",
    token_hash: HASH_RAHASIA,
    bergabung_pada: bergabung,
  });

const daftar = (cookie: string | null, sesi = "sesi0001") =>
  app.inject({ method: "GET", url: `/api/dosen/sesi/${sesi}/perangkat`, headers: cookie ? { cookie } : {} });

const telemetri = (seq: number, ts: number, o: Record<string, unknown> = {}) =>
  Buffer.from(
    JSON.stringify({
      v: 1,
      seq,
      ts,
      window_ms: 5000,
      n: 250,
      activity: "lari",
      confidence: 0.9,
      steps: 6,
      jumps: 0,
      mag_mean: 9.81,
      mag_std: 0.1,
      dom_freq_hz: 0,
      peak_g: 1.02,
      min_g: 0.98,
      battery: 0.8,
      bytes_raw: 12000,
      ...o,
    }),
  );

describe("GET /api/dosen/sesi/{id}/perangkat", () => {
  it("tanpa cookie 401; id tidak valid 400; sesi tidak ada 404", async () => {
    const { cookie } = await siapkan();
    expect((await daftar(null)).statusCode).toBe(401);
    const salah = await daftar(cookie, "BUKAN-ID");
    expect(salah.statusCode).toBe(400);
    expect(salah.json()).toEqual({ error: "id_tidak_valid" });
    const tidakAda = await daftar(cookie, "sesi9999");
    expect(tidakAda.statusCode).toBe(404);
    expect(tidakAda.json()).toEqual({ error: "sesi_tidak_ditemukan" });
  });

  it("200 tanpa Origin (GET), no-store, sesi kosong → daftar kosong", async () => {
    const { cookie } = await siapkan();
    const res = await daftar(cookie);
    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    const j = skemaDaftarPerangkatJawaban.parse(res.json());
    expect(j).toEqual({
      session_id: "sesi0001",
      status: "aktif",
      counts: { hp: 0, hp_online: 0, hp_removed: 0, virtual: 0, virtual_online: 0 },
      devices: [],
    });
  });

  it("HP + virtual, urut bergabung, angka langsung dari ingest, tanpa token_hash", async () => {
    const { jam, repo, cookie } = await siapkan();
    tambahHp(repo, "hp000002", "Budi", AWAL + 10);
    tambahHp(repo, "hp000001", "Rina", AWAL + 5);
    repo.tambahVirtual("sesi0001", ["virt0001", "virt0002"], "virtual", AWAL + 20);
    const ingest = app.mqtt.ingest;
    const id = { sesiId: "sesi0001", perangkatId: "hp000001" };
    ingest.koneksiBaru(id);
    expect(ingest.terima(id, "status", Buffer.from(JSON.stringify({ v: 1, state: "online", ts: jam.t, clock_offset_ms: 0 }))).ok).toBe(true);
    jam.t += 100;
    expect(ingest.terima(id, "telemetri", telemetri(0, jam.t - 40)).ok).toBe(true);
    jam.t += 5000;
    // seq 1 hilang → 1 dari 3 = 33.33 %
    expect(ingest.terima(id, "telemetri", telemetri(2, jam.t - 60, { activity: "lompat", steps: 0, jumps: 2 }))).toEqual({ ok: true });

    const res = await daftar(cookie);
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain("hashrahasia");
    expect(res.body).not.toContain("token");
    expect(res.body).not.toContain("battery");
    const j = skemaDaftarPerangkatJawaban.parse(res.json());
    expect(j.devices.map((d) => d.device_id)).toEqual(["hp000001", "hp000002", "virt0001", "virt0002"]);
    const rina = j.devices[0]!;
    expect(rina).toMatchObject({
      nickname: "Rina",
      kind: "hp",
      platform: "ios",
      status: "online",
      removed_at: null,
      activity: "lompat",
      steps: 6,
      jumps: 2,
      loss_pct: 33.33,
      latency_ms: 50,
    });
    expect(j.devices[1]).toMatchObject({ nickname: "Budi", status: "offline", steps: null, activity: null });
    expect(j.devices[2]).toMatchObject({ nickname: "sim-0001", kind: "virtual", platform: "sim" });
    expect(j.counts).toEqual({ hp: 2, hp_online: 1, hp_removed: 0, virtual: 2, virtual_online: 0 });
  });

  it("Q2: HP yang dikeluarkan lewat rute tetap tampil, offline, angka null; virtual yang dihapus hilang", async () => {
    const { jam, repo, cookie } = await siapkan();
    tambahHp(repo, "hp000001", "Rina", AWAL);
    repo.tambahVirtual("sesi0001", ["virt0001"], "virtual", AWAL);
    const id = { sesiId: "sesi0001", perangkatId: "hp000001" };
    app.mqtt.ingest.koneksiBaru(id);
    expect(app.mqtt.ingest.terima(id, "telemetri", telemetri(0, jam.t)).ok).toBe(true);
    jam.t += 1000;
    const keluar = await app.inject({
      method: "POST",
      url: "/api/dosen/perangkat/hp000001/keluarkan",
      headers: { cookie, origin: ORIGIN_LOKAL },
    });
    expect(keluar.statusCode).toBe(204);
    jam.t += 1000;
    const hapus = await app.inject({
      method: "DELETE",
      url: "/api/dosen/sesi/sesi0001/virtual",
      headers: { cookie, origin: ORIGIN_LOKAL },
    });
    expect(hapus.statusCode).toBe(200);

    const j = skemaDaftarPerangkatJawaban.parse((await daftar(cookie)).json());
    expect(j.devices).toHaveLength(1);
    expect(j.devices[0]).toMatchObject({
      device_id: "hp000001",
      status: "offline",
      removed_at: AWAL + 1000,
      steps: null,
      activity: null,
    });
    expect(j.counts).toEqual({ hp: 0, hp_online: 0, hp_removed: 1, virtual: 0, virtual_online: 0 });
  });

  it("virtual yang di-online-kan penggerak dihitung virtual_online", async () => {
    const { repo, cookie } = await siapkan();
    repo.tambahVirtual("sesi0001", ["virt0001", "virt0002"], "virtual", AWAL);
    app.mqtt.virtualOnline("sesi0001", ["virt0001"]);
    const j: DaftarPerangkatJawaban = skemaDaftarPerangkatJawaban.parse((await daftar(cookie)).json());
    expect(j.counts).toMatchObject({ virtual: 2, virtual_online: 1 });
    expect(j.devices.find((d) => d.device_id === "virt0001")!.status).toBe("online");
  });

  it("Q5: sesi selesai tetap bisa dibaca, semua offline", async () => {
    const { jam, repo, cookie } = await siapkan();
    tambahHp(repo, "hp000001", "Rina", AWAL);
    const id = { sesiId: "sesi0001", perangkatId: "hp000001" };
    app.mqtt.ingest.koneksiBaru(id);
    jam.t += 1000;
    const akhir = await app.inject({
      method: "POST",
      url: "/api/dosen/sesi/sesi0001/akhiri",
      headers: { cookie, origin: ORIGIN_LOKAL },
    });
    expect(akhir.statusCode).toBe(200);
    const j = skemaDaftarPerangkatJawaban.parse((await daftar(cookie)).json());
    expect(j.status).toBe("selesai");
    expect(j.devices[0]).toMatchObject({ status: "offline", steps: null });
    expect(j.counts).toMatchObject({ hp: 1, hp_online: 0 });
  });

  it("perangkat sesi lain tidak ikut", async () => {
    const { repo, cookie } = await siapkan();
    repo.akhiriSesi("sesi0001", AWAL + 1);
    repo.buatSesi({ id: "sesi0002", kode: "XYZ789", judul: "Baru", dibuat_pada: AWAL + 2 });
    repo.tambahPerangkat({
      id: "hp000009",
      sesi_id: "sesi0002",
      nama_panggilan: "Sari",
      jenis: "hp",
      platform: "android",
      token_hash: HASH_RAHASIA,
      bergabung_pada: AWAL + 3,
    });
    const j = skemaDaftarPerangkatJawaban.parse((await daftar(cookie)).json());
    expect(j.devices).toEqual([]);
  });
});
