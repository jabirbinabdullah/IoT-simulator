/**
 * Tes integrasi broker MQTT (tugas 3.5): server sungguhan di 127.0.0.1 port acak, klien `mqtt`
 * sungguhan lewat WebSocket. Jam aplikasi dipalsukan; jeda putus dibuat 50 ms supaya cepat.
 */
import type { EventEmitter } from "node:events";
import { connect as connectNet } from "node:net";
import type { FastifyInstance } from "fastify";
import { connect, type IClientOptions, type MqttClient } from "mqtt";
import { skemaMetrik, skemaMonitorTokenJawaban, skemaPerintah, skemaSiaran, skemaStatistik, skemaTelemetri, topikPerangkat, topikSesi } from "@iot/shared";
import { WebSocket } from "ws";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OPSI_LOGGER, bangunAplikasi } from "../aplikasi.js";
import { Writable } from "node:stream";
import { bukaBasisData } from "../db/basisdata.js";
import { buatRepositori, type Repositori } from "../db/repositori.js";
import { buatToken, hashToken } from "../keamanan/token.js";
import { bacaKonfigurasi } from "../konfigurasi.js";
import { MAKS_KONEKSI, telemetriUntukPelanggan } from "./broker.js";

const SANDI = "kata-sandi-dosen-kuat";
const AWAL = 1_764_480_000_000;
const SESI = "sesi0001";
const A = "perang01";
const B = "perang02";
const ORIGIN = "http://localhost:3000";
const OPSI_WAIT = { timeout: 3000, interval: 20 };
const tunggu = (ms: number) => new Promise<void>((s) => setTimeout(s, ms));

let app: FastifyInstance | null = null;
let klienTerbuka: MqttClient[] = [];
let wsTerbuka: WebSocket[] = [];

afterEach(async () => {
  for (const c of klienTerbuka) c.end(true);
  for (const w of wsTerbuka) w.terminate();
  klienTerbuka = [];
  wsTerbuka = [];
  await app?.close();
  app = null;
});

const tokenPerangkat: Record<string, string> = {};

async function siapkan(
  o: {
    batasWaktuConnectMs?: number;
    maksKoneksiMqtt?: number;
    sebelumListen?: (repo: Repositori) => void;
    /** true = biarkan timer Agregator (statistik/metrik tiap 1 dtk) berjalan; bawaan: dihentikan */
    agregator?: boolean;
  /** baris log (JSON pino) ditampung ke sini bila diisi */
  tampungLog?: string[];
    /** SIMPAN_VIRTUAL=1 (tugas 3.9b) */
    simpanVirtual?: boolean;
  } = {},
) {
  const jam = { t: AWAL };
  const db = bukaBasisData(":memory:");
  const repo = buatRepositori(db);
  app = bangunAplikasi({
    repo,
    konfigurasi: bacaKonfigurasi({
      TEACHER_PASSWORD: SANDI,
      PUBLIC_URL: "https://kelas-uji.trycloudflare.com",
      ...(o.simpanVirtual ? { SIMPAN_VIRTUAL: "1" } : {}),
    }),
    jam: () => jam.t,
    jedaPutusMs: 50,
    ...(o.tampungLog
      ? {
          logger: {
            ...OPSI_LOGGER,
            stream: new Writable({
              write(potongan, _enc, selesai) {
                o.tampungLog!.push(potongan.toString());
                selesai();
              },
            }),
          },
        }
      : {}),
    ...(o.batasWaktuConnectMs !== undefined ? { batasWaktuConnectMs: o.batasWaktuConnectMs } : {}),
    ...(o.maksKoneksiMqtt !== undefined ? { maksKoneksiMqtt: o.maksKoneksiMqtt } : {}),
  });
  repo.buatSesi({ id: SESI, kode: "ABC234", judul: "Kelas", dibuat_pada: AWAL });
  for (const [i, id] of [A, B].entries()) {
    const token = buatToken();
    tokenPerangkat[id] = token;
    repo.tambahPerangkat({
      id,
      sesi_id: SESI,
      nama_panggilan: `Hp${i}`,
      jenis: "hp",
      platform: "android",
      token_hash: hashToken(token),
      bergabung_pada: AWAL,
    });
  }
  o.sebelumListen?.(repo);
  await app.listen({ port: 0, host: "127.0.0.1" });
  // Sejak 3.7b server menyiarkan statistik/metrik tiap 1 dtk ke `kelas/{sesi}/#` dan menolkan
  // penghitung. Itu membuat tes yang menghitung pesan monitor atau memanggil penghitung.ambil()
  // bergantung pada waktu (S-A pernah gagal sesekali). Timer dihentikan di semua tes kecuali
  // yang memang menguji Agregator (`agregator: true`).
  if (!o.agregator) app.mqtt.agregator.berhenti();
  const alamat = app.server.address();
  const port = typeof alamat === "object" && alamat ? alamat.port : 0;
  return { app, repo, db, jam, port, url: `ws://127.0.0.1:${port}/mqtt` };
}

type Lingkungan = Awaited<ReturnType<typeof siapkan>>;

interface Klien {
  c: MqttClient;
  pesan: Array<{ topic: string; isi: string }>;
  tertutup: () => boolean;
}

/** Membuat klien dan menunggu sampai tersambung atau ditolak. */
function sambung(env: Lingkungan, o: Partial<IClientOptions> & { clientId: string }): Promise<Klien & { berhasil: boolean }> {
  const c = connect(env.url, {
    username: o.clientId,
    password: tokenPerangkat[o.clientId] ?? "",
    keepalive: 30,
    reconnectPeriod: 0,
    clean: true,
    // 3.10 (P10): dulu 3 dtk. Terlalu ketat saat laptop sibuk / tes cakupan (WS + autentikasi + DB
    // bisa > 3 dtk) sehingga klien sah tampak "ditolak", dan sekaligus menutupi temuan S-1. Sejak
    // S-1 diperbaiki, setiap penolakan dijawab server dengan cepat, jadi batas ini hanya
    // berpengaruh pada klien yang sah.
    connectTimeout: 15_000,
    ...o,
  });
  klienTerbuka.push(c);
  const k = { c, pesan: [] as Klien["pesan"], tertutup: () => false };
  let tutup = false;
  k.tertutup = () => tutup;
  c.on("message", (topic, payload) => k.pesan.push({ topic, isi: payload.toString() }));
  c.on("error", () => {});
  c.on("close", () => {
    tutup = true;
  });
  return new Promise((selesai) => {
    c.once("connect", () => selesai({ ...k, berhasil: true }));
    c.once("close", () => selesai({ ...k, berhasil: false }));
  });
}

function langganan(k: Klien, topik: string, qos: 0 | 1 = 1): Promise<number> {
  return new Promise((selesai) => {
    // Bila ada kode 128, mqtt.js mengisi galat dan tidak mengubah daftar langganan; kode asli
    // dibaca dari paket SUBACK (argumen ketiga).
    k.c.subscribe(topik, { qos }, (_err, _subs, paket) => {
      const g = (paket as { granted?: number[] } | undefined)?.granted;
      selesai(g?.[0] ?? -1);
    });
  });
}

async function sambungSah(env: Lingkungan, id: string, o: Partial<IClientOptions> = {}) {
  const k = await sambung(env, { clientId: id, ...o });
  expect(k.berhasil, `klien ${id} harus tersambung`).toBe(true);
  return k;
}

const peristiwa = (repo: Repositori, jenis: string) =>
  repo.peristiwaTerbaru(SESI, 100).filter((e) => e.jenis === jenis);

/** Login dosen lewat inject, lalu kembalikan fungsi untuk memanggil API dosen. */
async function dosen(env: Lingkungan) {
  const res = await env.app.inject({
    method: "POST",
    url: "/api/dosen/login",
    remoteAddress: "127.0.0.1",
    headers: { origin: ORIGIN },
    payload: { password: SANDI },
  });
  const c = res.cookies.find((x) => x.name === "dosen")!;
  const cookie = `dosen=${c.value}`;
  return (method: "POST" | "DELETE", url: string) =>
    env.app.inject({ method, url, headers: { cookie, origin: ORIGIN } });
}

const topikPerintah = (id: string) => topikPerangkat(SESI, id, "perintah");
const topikStatus = (id: string) => topikPerangkat(SESI, id, "status");
const topikTelemetri = (id: string) => topikPerangkat(SESI, id, "telemetri");

/** Telemetri sah menurut skemaTelemetri; ts = jam uji awal (jam aplikasi di tes dibekukan di AWAL). */
const objekTelemetri = (seq = 0, o: Record<string, unknown> = {}) => ({
  v: 1,
  seq,
  ts: AWAL,
  window_ms: 2000,
  n: 100,
  activity: "diam",
  confidence: 0.9,
  steps: 0,
  jumps: 0,
  mag_mean: 9.81,
  mag_std: 0.1,
  dom_freq_hz: 0,
  peak_g: 1.02,
  min_g: 0.98,
  battery: 0.8,
  bytes_raw: 4800,
  ...o,
});
const telemetriSah = (seq = 0, o: Record<string, unknown> = {}) => JSON.stringify(objekTelemetri(seq, o));
/** Bentuk telemetri yang sampai di monitor sejak 3.10 S-2 (C13): sama, hanya battery = null. */
const diMonitor = (json: string) => JSON.stringify({ ...(JSON.parse(json) as object), battery: null });
/**
 * Telemetri sah yang dipadatkan tepat `panjang` byte: angka mag_mean diberi nol di belakang koma
 * (tetap JSON sah dan nilainya tetap 9,81), jadi bukan sekadar teks sampah.
 */
const telemetriSahPanjang = (panjang: number) => {
  const dasar = telemetriSah(0);
  const isi = dasar.replace('"mag_mean":9.81', `"mag_mean":9.81${"0".repeat(panjang - dasar.length)}`);
  expect(Buffer.byteLength(isi)).toBe(panjang);
  return isi;
};
const STATUS_OFFLINE = '{"v":1,"state":"offline"}';

// ---------------------------------------------------------------------------

describe("broker: koneksi dan autentikasi", () => {
  it("perangkat dengan token benar bisa tersambung", async () => {
    const env = await siapkan();
    const k = await sambungSah(env, A);
    expect(k.c.connected).toBe(true);
    await vi_waitFor(() => env.app.mqtt.jumlahKlien === 1);
  });

  it("token salah ditolak dan dicatat tolak_auth token_salah tanpa menyimpan token", async () => {
    const env = await siapkan();
    const salah = "f".repeat(64);
    const k = await sambung(env, { clientId: A, password: salah });
    expect(k.berhasil).toBe(false);
    const ev = peristiwa(env.repo, "tolak_auth");
    expect(ev).toHaveLength(1);
    expect(JSON.parse(ev[0]!.detail!)).toEqual({ alasan: "token_salah" });
    expect(ev[0]!.perangkat_id).toBe(A);
    expect(JSON.stringify(ev)).not.toContain(salah);
    expect(JSON.stringify(ev)).not.toContain(tokenPerangkat[A]);
  });

  it("token dengan panjang salah atau kosong ditolak", async () => {
    const env = await siapkan();
    expect((await sambung(env, { clientId: A, password: "pendek" })).berhasil).toBe(false);
    expect((await sambung(env, { clientId: A, password: "" })).berhasil).toBe(false);
  });

  it("perangkat yang dicabut ditolak, bahkan dengan token benar, alasan 'dicabut'", async () => {
    const env = await siapkan();
    env.repo.cabutPerangkat(A, AWAL + 1);
    expect((await sambung(env, { clientId: A })).berhasil).toBe(false);
    const ev = peristiwa(env.repo, "tolak_auth");
    expect(JSON.parse(ev[0]!.detail!)).toEqual({ alasan: "dicabut" });
  });

  it("perangkat dicabut dengan token SALAH tetap dicatat 'dicabut' (status dicek sebelum token)", async () => {
    const env = await siapkan();
    env.repo.cabutPerangkat(A, AWAL + 1);
    await sambung(env, { clientId: A, password: "f".repeat(64) });
    expect(JSON.parse(peristiwa(env.repo, "tolak_auth")[0]!.detail!)).toEqual({ alasan: "dicabut" });
  });

  it("sesi sudah selesai: perangkat ditolak dengan alasan sesi_tidak_aktif", async () => {
    const env = await siapkan();
    env.repo.akhiriSesi(SESI, AWAL + 5);
    expect((await sambung(env, { clientId: A })).berhasil).toBe(false);
    expect(JSON.parse(peristiwa(env.repo, "tolak_auth")[0]!.detail!)).toEqual({ alasan: "sesi_tidak_aktif" });
  });

  it("perangkat virtual ditolak walaupun token_hash-nya cocok, alasan 'virtual' (3.9a)", async () => {
    const env = await siapkan();
    const token = buatToken();
    tokenPerangkat.virt0001 = token;
    env.repo.tambahPerangkat({
      id: "virt0001",
      sesi_id: SESI,
      nama_panggilan: "sim-0001",
      jenis: "virtual",
      platform: "sim",
      token_hash: hashToken(token),
      bergabung_pada: AWAL,
    });
    expect((await sambung(env, { clientId: "virt0001" })).berhasil).toBe(false);
    const ev = peristiwa(env.repo, "tolak_auth");
    expect(ev).toHaveLength(1);
    expect(JSON.parse(ev[0]!.detail!)).toEqual({ alasan: "virtual" });
    expect(env.app.mqtt.jumlahKlien).toBe(0);
  });

  it("lupakanVirtual membuang keadaan ingest perangkat virtual (3.9a)", async () => {
    const env = await siapkan();
    const spy = vi.spyOn(env.app.mqtt.ingest, "lupakanPerangkat");
    env.app.mqtt.lupakanVirtual(["virt0001", "virt0002"]);
    expect(spy.mock.calls.map((c) => c[0])).toEqual(["virt0001", "virt0002"]);
  });

  describe("perangkat virtual: alasan penolakan (3.9a, QA)", () => {
    const tambahVirtual = (env: Lingkungan, tokenHash: string) =>
      env.repo.tambahPerangkat({
        id: "virt0001",
        sesi_id: SESI,
        nama_panggilan: "sim-0001",
        jenis: "virtual",
        platform: "sim",
        token_hash: tokenHash,
        bergabung_pada: AWAL,
      });

    it("virtual dengan token SALAH tetap dicatat 'virtual', bukan 'token_salah'", async () => {
      const env = await siapkan();
      tambahVirtual(env, hashToken(buatToken()));
      const k = await sambung(env, { clientId: "virt0001", password: "f".repeat(64) });
      expect(k.berhasil).toBe(false);
      const ev = peristiwa(env.repo, "tolak_auth");
      expect(ev).toHaveLength(1);
      expect(JSON.parse(ev[0]!.detail!)).toEqual({ alasan: "virtual" });
      expect(ev[0]!.perangkat_id).toBe("virt0001");
    });

    it("virtual dengan token_hash bawaan server ('virtual') tidak bisa masuk memakai sandi 'virtual' atau kosong", async () => {
      const env = await siapkan();
      tambahVirtual(env, "virtual");
      expect((await sambung(env, { clientId: "virt0001", password: "virtual" })).berhasil).toBe(false);
      expect((await sambung(env, { clientId: "virt0001", password: "" })).berhasil).toBe(false);
      // sandi kosong ditolak lebih awal tanpa jejak; sandi 'virtual' dicatat dengan alasan 'virtual'
      const ev = peristiwa(env.repo, "tolak_auth");
      expect(ev).toHaveLength(1);
      expect(JSON.parse(ev[0]!.detail!)).toEqual({ alasan: "virtual" });
    });

    it("virtual yang sudah dihapus dicatat 'dicabut' (status dicek lebih dulu)", async () => {
      const env = await siapkan();
      tambahVirtual(env, "virtual");
      env.repo.cabutPerangkat("virt0001", AWAL + 1);
      await sambung(env, { clientId: "virt0001" });
      expect(JSON.parse(peristiwa(env.repo, "tolak_auth")[0]!.detail!)).toEqual({ alasan: "dicabut" });
    });

    it("virtual di sesi yang sudah selesai dicatat 'sesi_tidak_aktif'", async () => {
      const env = await siapkan();
      tambahVirtual(env, "virtual");
      env.repo.akhiriSesi(SESI, AWAL + 5);
      await sambung(env, { clientId: "virt0001" });
      expect(JSON.parse(peristiwa(env.repo, "tolak_auth")[0]!.detail!)).toEqual({ alasan: "sesi_tidak_aktif" });
    });

    it("HP biasa tetap bisa tersambung ketika ada perangkat virtual di sesi yang sama", async () => {
      const env = await siapkan();
      tambahVirtual(env, "virtual");
      await sambungSah(env, A);
      expect(peristiwa(env.repo, "tolak_auth")).toHaveLength(0);
    });
  });

  it("username tak dikenal ditolak dan tidak ada peristiwa", async () => {
    const env = await siapkan();
    const k = await sambung(env, { clientId: "tidakada1", password: "a".repeat(64) });
    expect(k.berhasil).toBe(false);
    expect(env.repo.peristiwaTerbaru(SESI, 100).filter((e) => e.jenis === "tolak_auth")).toHaveLength(0);
  });

  it("clientId berbeda dari username ditolak", async () => {
    const env = await siapkan();
    const k = await sambung(env, { clientId: B, username: A, password: tokenPerangkat[A] });
    expect(k.berhasil).toBe(false);
  });

  it("clean session false ditolak", async () => {
    const env = await siapkan();
    expect((await sambung(env, { clientId: A, clean: false })).berhasil).toBe(false);
  });

  it("keepalive 0 dan 9 ditolak; 10 diterima", async () => {
    const env = await siapkan();
    expect((await sambung(env, { clientId: A, keepalive: 0 })).berhasil).toBe(false);
    expect((await sambung(env, { clientId: A, keepalive: 9 })).berhasil).toBe(false);
    expect((await sambung(env, { clientId: A, keepalive: 10 })).berhasil).toBe(true);
  });

  it("Last Will ke topik perangkat lain ditolak saat connect", async () => {
    const env = await siapkan();
    const k = await sambung(env, {
      clientId: A,
      will: { topic: topikStatus(B), payload: "{}", qos: 1, retain: false },
    });
    expect(k.berhasil).toBe(false);
  });
});

describe("broker: ACL publish dan subscribe", () => {
  it("publish ke topik perangkat lain: klien diputus dan dicatat tolak_acl", async () => {
    const env = await siapkan();
    const mon = await (async () => {
      const t = await tokenMonitor(env);
      return sambung(env, { clientId: t.monitor_id, password: t.token });
    })();
    expect(mon.berhasil).toBe(true);
    await langganan(mon, `kelas/${SESI}/#`);
    const k = await sambungSah(env, A);
    k.c.publish(topikTelemetri(B), "{}", { qos: 0 });
    await vi_waitFor(() => k.tertutup());
    const ev = peristiwa(env.repo, "tolak_acl");
    expect(ev).toHaveLength(1);
    expect(JSON.parse(ev[0]!.detail!)).toEqual({ alasan: "bukan_topik_sendiri" });
    expect(ev[0]!.perangkat_id).toBe(A);
    await tunggu(100);
    expect(mon.pesan.filter((p) => p.topic === topikTelemetri(B))).toHaveLength(0);
  });

  it("publish dengan retain: klien diputus", async () => {
    const env = await siapkan();
    const k = await sambungSah(env, A);
    k.c.publish(topikTelemetri(A), "{}", { qos: 0, retain: true });
    await vi_waitFor(() => k.tertutup());
    expect(JSON.parse(peristiwa(env.repo, "tolak_acl")[0]!.detail!)).toEqual({ alasan: "retain" });
  });

  it("payload lebih dari 1 KB (tetapi di bawah 4 KB): klien diputus alasan ukuran", async () => {
    const env = await siapkan();
    const k = await sambungSah(env, A);
    k.c.publish(topikTelemetri(A), "a".repeat(1025), { qos: 0 });
    await vi_waitFor(() => k.tertutup());
    expect(JSON.parse(peristiwa(env.repo, "tolak_acl")[0]!.detail!)).toEqual({ alasan: "ukuran" });
  });

  it("pesan WebSocket lebih dari 4 KB memutus koneksi", async () => {
    const env = await siapkan();
    const k = await sambungSah(env, A);
    k.c.publish(topikTelemetri(A), "a".repeat(5000), { qos: 0 });
    await vi_waitFor(() => k.tertutup());
  });

  it("publish sah (telemetri sendiri) diterima monitor", async () => {
    const env = await siapkan();
    const t = await tokenMonitor(env);
    const mon = await sambung(env, { clientId: t.monitor_id, password: t.token });
    expect(await langganan(mon, `kelas/${SESI}/#`)).toBe(1);
    const k = await sambungSah(env, A);
    const isi = telemetriSah(0);
    k.c.publish(topikTelemetri(A), isi, { qos: 0 });
    await vi_waitFor(() => mon.pesan.length === 1);
    expect(mon.pesan[0]).toEqual({ topic: topikTelemetri(A), isi: diMonitor(isi) });
    expect(k.c.connected).toBe(true);
  });

  it("monitor yang mencoba publish diputus", async () => {
    const env = await siapkan();
    const t = await tokenMonitor(env);
    const mon = await sambung(env, { clientId: t.monitor_id, password: t.token });
    mon.c.publish(topikTelemetri(A), "{}", { qos: 0 });
    await vi_waitFor(() => mon.tertutup());
  });

  it("subscribe ilegal dijawab 128 dan klien tetap tersambung", async () => {
    const env = await siapkan();
    const k = await sambungSah(env, A);
    for (const f of ["#", "+/+", "$SYS/#", `kelas/${SESI}/#`, topikPerintah(B), `kelas/${SESI}/metrik`]) {
      expect(await langganan(k, f), f).toBe(128);
    }
    expect(k.c.connected).toBe(true);
    expect(await langganan(k, topikPerintah(A))).toBe(1);
    expect(peristiwa(env.repo, "tolak_acl")).toHaveLength(0);
  });

  it("perangkat A tidak menerima perintah untuk perangkat B", async () => {
    const env = await siapkan();
    const a = await sambungSah(env, A);
    const b = await sambungSah(env, B);
    expect(await langganan(a, topikPerintah(A))).toBe(1);
    expect(await langganan(b, topikPerintah(B))).toBe(1);
    expect(await langganan(a, topikPerintah(B))).toBe(128);
    env.app.mqtt.terbitkan(topikPerintah(B), { type: "getar" }, 1);
    await vi_waitFor(() => b.pesan.length === 1);
    await tunggu(100);
    expect(a.pesan).toHaveLength(0);
  });

  it("monitor tidak boleh berlangganan di luar sesinya", async () => {
    const env = await siapkan();
    const t = await tokenMonitor(env);
    const mon = await sambung(env, { clientId: t.monitor_id, password: t.token });
    expect(await langganan(mon, "#")).toBe(128);
    expect(await langganan(mon, "kelas/sesi0002/#")).toBe(128);
    expect(await langganan(mon, `kelas/${SESI}/#`)).toBe(1);
  });
});

describe("broker: Last Will", () => {
  const will = (id: string) => ({
    topic: topikStatus(id),
    payload: STATUS_OFFLINE,
    qos: 1 as const,
    retain: false,
  });

  it("Last Will sah diteruskan ke monitor saat klien putus mendadak", async () => {
    const env = await siapkan();
    const t = await tokenMonitor(env);
    const mon = await sambung(env, { clientId: t.monitor_id, password: t.token });
    await langganan(mon, `kelas/${SESI}/#`);
    const k = await sambungSah(env, A, { will: will(A) });
    (k.c as unknown as { stream: { destroy(): void } }).stream.destroy();
    await vi_waitFor(() => mon.pesan.some((p) => p.topic === topikStatus(A)));
    expect(mon.pesan.find((p) => p.topic === topikStatus(A))!.isi).toBe(STATUS_OFFLINE);
  });

  it("Last Will setelah perangkat dikeluarkan TIDAK diteruskan", async () => {
    const env = await siapkan();
    const t = await tokenMonitor(env);
    const mon = await sambung(env, { clientId: t.monitor_id, password: t.token });
    await langganan(mon, `kelas/${SESI}/#`);
    const k = await sambungSah(env, A, { will: will(A) });
    await langganan(k, topikPerintah(A));
    env.repo.cabutPerangkat(A, AWAL + 1);
    env.app.mqtt.keluarkanPerangkat(SESI, A);
    await vi_waitFor(() => k.tertutup());
    await tunggu(200);
    expect(mon.pesan.filter((p) => p.topic === topikStatus(A))).toHaveLength(0);
  });
});

describe("broker: koneksi ganda, keluarkan, sesi berakhir", () => {
  it("koneksi kedua dengan clientId sama menggantikan yang pertama", async () => {
    const env = await siapkan();
    const k1 = await sambungSah(env, A);
    const k2 = await sambungSah(env, A);
    await vi_waitFor(() => k1.tertutup());
    expect(k2.c.connected).toBe(true);
    expect(env.app.mqtt.jumlahKlien).toBe(1);
  });

  it("keluarkan: perangkat menerima perintah 'dikeluarkan', diputus, dan tidak bisa sambung lagi", async () => {
    const env = await siapkan();
    const call = await dosen(env);
    const k = await sambungSah(env, A);
    await langganan(k, topikPerintah(A));
    const res = await call("POST", `/api/dosen/perangkat/${A}/keluarkan`);
    expect(res.statusCode).toBe(204);
    await vi_waitFor(() => k.pesan.length === 1);
    expect(JSON.parse(k.pesan[0]!.isi)).toMatchObject({ type: "dikeluarkan" });
    await vi_waitFor(() => k.tertutup());
    expect((await sambung(env, { clientId: A })).berhasil).toBe(false);
    expect(JSON.parse(peristiwa(env.repo, "tolak_auth")[0]!.detail!)).toEqual({ alasan: "dicabut" });
  });

  it("keluarkan perangkat lain tidak mengganggu perangkat yang tidak dikeluarkan", async () => {
    const env = await siapkan();
    const call = await dosen(env);
    const a = await sambungSah(env, A);
    const b = await sambungSah(env, B);
    await call("POST", `/api/dosen/perangkat/${A}/keluarkan`);
    await vi_waitFor(() => a.tertutup());
    await tunggu(100);
    expect(b.c.connected).toBe(true);
  });

  it("akhiri sesi: semua klien (HP + monitor) menerima sesi_berakhir lalu diputus; token monitor hangus", async () => {
    const env = await siapkan();
    const call = await dosen(env);
    const t = await tokenMonitor(env);
    const mon = await sambung(env, { clientId: t.monitor_id, password: t.token });
    expect(await langganan(mon, `kelas/${SESI}/#`)).toBe(1);
    const k = await sambungSah(env, A);
    await langganan(k, topikSesi(SESI, "siaran"));
    const res = await call("POST", `/api/dosen/sesi/${SESI}/akhiri`);
    expect(res.statusCode).toBe(200);
    // Monitor juga menerima pesan retained kosong statistik/metrik, jadi tunggu siarannya secara spesifik.
    const siaranMonitor = () => mon.pesan.find((p) => p.topic === topikSesi(SESI, "siaran"));
    await vi_waitFor(() => k.pesan.length === 1 && siaranMonitor() !== undefined);
    expect(JSON.parse(k.pesan[0]!.isi)).toMatchObject({ type: "sesi_berakhir" });
    expect(JSON.parse(siaranMonitor()!.isi)).toMatchObject({ type: "sesi_berakhir" });
    await vi_waitFor(() => k.tertutup() && mon.tertutup());
    expect((await sambung(env, { clientId: t.monitor_id, password: t.token })).berhasil).toBe(false);
    expect((await sambung(env, { clientId: A })).berhasil).toBe(false);
  });

  it("akhiri sesi: pesan retained statistik/metrik dihapus (monitor menerima pesan kosong, broker tidak menyimpannya lagi)", async () => {
    const env = await siapkan();
    const call = await dosen(env);
    const t = await tokenMonitor(env);
    const mon = await sambung(env, { clientId: t.monitor_id, password: t.token });
    expect(await langganan(mon, `kelas/${SESI}/#`)).toBe(1);
    // Pesan retained lama (dari server) ada sebelum sesi berakhir.
    env.app.mqtt.terbitkan(topikSesi(SESI, "statistik"), { lama: 1 }, 0, true);
    env.app.mqtt.terbitkan(topikSesi(SESI, "metrik"), { lama: 1 }, 0, true);
    await vi_waitFor(() => mon.pesan.length === 2);
    expect(await adaRetained(env, topikSesi(SESI, "statistik"))).toBe(true);
    expect(await adaRetained(env, topikSesi(SESI, "metrik"))).toBe(true);
    mon.pesan.length = 0;

    expect((await call("POST", `/api/dosen/sesi/${SESI}/akhiri`)).statusCode).toBe(200);
    const kosong = (jenis: "statistik" | "metrik") =>
      mon.pesan.some((p) => p.topic === topikSesi(SESI, jenis) && p.isi === "");
    await vi_waitFor(() => kosong("statistik") && kosong("metrik"));
    expect(await adaRetained(env, topikSesi(SESI, "statistik"))).toBe(false);
    expect(await adaRetained(env, topikSesi(SESI, "metrik"))).toBe(false);
  });

  it("hapus sesi segera setelah klien tersambung: klien tetap diputus", async () => {
    const env = await siapkan();
    const call = await dosen(env);
    const k = await sambungSah(env, A);
    const res = await call("DELETE", `/api/dosen/sesi/${SESI}`);
    expect(res.statusCode).toBe(204);
    await vi_waitFor(() => k.tertutup());
  });

  it("hapus sesi: klien yang sudah mantap tersambung diputus", async () => {
    const env = await siapkan();
    const call = await dosen(env);
    const k = await sambungSah(env, A);
    await vi_waitFor(() => env.app.mqtt.jumlahKlien === 1);
    const res = await call("DELETE", `/api/dosen/sesi/${SESI}`);
    expect(res.statusCode).toBe(204);
    await vi_waitFor(() => k.tertutup());
  });
});

describe("broker: token monitor dan lapisan WebSocket", () => {
  it("monitor dengan token benar tersambung; token salah ditolak", async () => {
    const env = await siapkan();
    const t = await tokenMonitor(env);
    expect((await sambung(env, { clientId: t.monitor_id, password: t.token })).berhasil).toBe(true);
    expect((await sambung(env, { clientId: t.monitor_id, password: "0".repeat(64) })).berhasil).toBe(false);
  });

  it("token monitor kedaluwarsa (jam maju 8 jam) ditolak", async () => {
    const env = await siapkan();
    const t = await tokenMonitor(env);
    env.jam.t += 8 * 60 * 60 * 1000;
    expect((await sambung(env, { clientId: t.monitor_id, password: t.token })).berhasil).toBe(false);
  });

  it("path upgrade selain /mqtt ditolak 404", async () => {
    const env = await siapkan();
    for (const path of ["/", "/lain", "/mqtt/", "/mqtt?x=1", "/MQTT"]) {
      expect(await kodeUpgrade(env.url.replace("/mqtt", path)), path).toBe(404);
    }
  });

  it("ember per IP: upgrade ke-151 dari IP Cloudflare yang sama ditolak 429, IP lain masih boleh", async () => {
    const env = await siapkan();
    const hdr = { "cf-connecting-ip": "198.51.100.9" };
    // Buka lalu tutup tiap soket berurutan supaya batas 60 soket belum-login tidak ikut kena.
    for (let i = 0; i < 150; i++) {
      const w = new WebSocket(env.url, "mqtt", { headers: hdr });
      w.on("error", () => {});
      await new Promise<void>((s) => w.once("open", () => s()));
      await new Promise<void>((s) => {
        w.once("close", () => s());
        w.close();
      });
    }
    expect(await kodeUpgrade(env.url, hdr)).toBe(429);
    expect(await kodeUpgrade(env.url, { "cf-connecting-ip": "198.51.100.10" })).toBe(101);
  }, 30000);

  it("app.close() selesai walau masih ada klien tersambung", async () => {
    const env = await siapkan();
    await sambungSah(env, A);
    await sambungSah(env, B);
    await vi_waitFor(() => env.app.mqtt.jumlahKlien === 2);
    const a = app!;
    app = null;
    const penutupan = a.close();
    const selesai = await Promise.race([penutupan.then(() => true), tunggu(3000).then(() => false)]);
    // bersihkan dulu supaya tes tidak meninggalkan server yang menggantung
    for (const c of klienTerbuka) c.end(true);
    await penutupan;
    expect(selesai, "app.close() tidak boleh menunggu klien MQTT yang masih tersambung").toBe(true);
  }, 15000);
});

describe("broker: penjaga ukuran paket (T1)", () => {
  it("header CONNECT yang mengaku 10 MB lalu banjir frame 4000 byte: koneksi diputus cepat, preConnect tidak pernah jalan", async () => {
    const env = await siapkan();
    let preConnectDipanggil = 0;
    const asli = env.app.mqtt.aedes.preConnect;
    env.app.mqtt.aedes.preConnect = (c, p, cb) => {
      preConnectDipanggil++;
      asli.call(env.app.mqtt.aedes, c, p, cb);
    };
    const w = bukaMentah(env, "198.51.100.1");
    await new Promise<void>((s) => w.once("open", () => s()));
    let tertutup = false;
    w.once("close", () => {
      tertutup = true;
    });
    const mulai = Date.now();
    let terkirim = 0;
    w.send(Buffer.concat([Buffer.from([0x10]), varintMqtt(10_000_000)]));
    terkirim += 5;
    const frame = Buffer.alloc(4000, 0x41);
    for (let i = 0; i < 100 && !tertutup && w.readyState === WebSocket.OPEN; i++) {
      w.send(frame);
      terkirim += frame.length;
      await tunggu(5);
    }
    await vi_waitFor(() => tertutup);
    expect(Date.now() - mulai).toBeLessThan(1000);
    // Penjaga memutus begitu header terbaca; sedikit frame boleh sudah dalam perjalanan.
    expect(terkirim).toBeLessThan(40_000);
    expect(preConnectDipanggil).toBe(0);
    expect(env.app.mqtt.jumlahKlien).toBe(0);
    // klien sah lain tetap bisa connect
    const k = await sambungSah(env, A);
    expect(k.c.connected).toBe(true);
  });

  it("PUBLISH 3 KB dari perangkat sah yang dipecah ke frame kecil diputus", async () => {
    const env = await siapkan();
    const mon = await (async () => {
      const t = await tokenMonitor(env);
      return sambung(env, { clientId: t.monitor_id, password: t.token });
    })();
    await langganan(mon, `kelas/${SESI}/#`);
    const w = bukaMentah(env, "198.51.100.2");
    await new Promise<void>((s) => w.once("open", () => s()));
    let tertutup = false;
    w.once("close", () => {
      tertutup = true;
    });
    w.send(paketConnect(A, tokenPerangkat[A]!));
    await tunggu(150); // CONNACK
    const topik = Buffer.from(topikTelemetri(A));
    const isi = Buffer.alloc(3000, 0x61);
    const sisa = Buffer.concat([Buffer.from([0, topik.length]), topik, isi]);
    const pub = Buffer.concat([Buffer.from([0x30]), varintMqtt(sisa.length), sisa]);
    for (let i = 0; i < pub.length && !tertutup && w.readyState === WebSocket.OPEN; i += 100) {
      w.send(pub.subarray(i, i + 100));
      await tunggu(2);
    }
    await vi_waitFor(() => tertutup);
    await tunggu(100);
    expect(mon.pesan.filter((p) => p.topic === topikTelemetri(A))).toHaveLength(0);
  });

  it("PUBLISH 1 KB yang sah tetap lolos (tidak terganggu penjaga)", async () => {
    const env = await siapkan();
    const t = await tokenMonitor(env);
    const mon = await sambung(env, { clientId: t.monitor_id, password: t.token });
    await langganan(mon, `kelas/${SESI}/#`);
    const k = await sambungSah(env, A);
    const isi = telemetriSahPanjang(1024); // telemetri sah, tepat 1024 byte
    k.c.publish(topikTelemetri(A), isi, { qos: 0 });
    await vi_waitFor(() => mon.pesan.length === 1);
    expect(isi).toHaveLength(1024); // yang dikirim HP tepat 1 KB dan tidak diputus penjaga
    expect(mon.pesan[0]!.isi).toBe(diMonitor(isi));
    expect(k.c.connected).toBe(true);
  });
});

describe("broker: batas soket belum-login dan waktu CONNECT (S1)", () => {
  it("60 soket tanpa CONNECT penuh: upgrade ke-61 tetap diterima (101), soket belum-login tertua ditutup server, jumlah belum-login tidak lebih dari 60", async () => {
    const env = await siapkan();
    const sah = await sambungSah(env, A); // sudah login sebelum soket menggantung
    await vi_waitFor(() => env.app.mqtt.jumlahKlien === 1);
    const ws: WebSocket[] = [];
    for (let i = 0; i < 60; i++) {
      const w = bukaMentah(env, `203.0.113.${i + 1}`);
      await new Promise<void>((s) => w.once("open", () => s()));
      ws.push(w);
    }
    expect(env.app.mqtt.jumlahBelumLogin).toBe(60);
    expect(await kodeUpgrade(env.url, { "cf-connecting-ip": "203.0.113.200" })).toBe(101);
    // soket tertua ditutup oleh server, bukan oleh klien
    await vi_waitFor(() => ws[0]!.readyState === WebSocket.CLOSED);
    expect(ws[1]!.readyState).toBe(WebSocket.OPEN);
    expect(env.app.mqtt.jumlahBelumLogin).toBeLessThanOrEqual(60);
    // tidak boleh menggusur berlebihan (review ulang 3.5 R-4)
    expect(env.app.mqtt.jumlahBelumLogin).toBeGreaterThanOrEqual(59);
    expect(sah.c.connected).toBe(true);
    expect(env.app.mqtt.jumlahKlien).toBe(1);
  }, 20000);

  it("klien yang sudah login tidak dihitung sebagai belum-login, dan klien sah baru tetap bisa connect walau 60 soket menggantung", async () => {
    const env = await siapkan();
    const sah = await sambungSah(env, A);
    await vi_waitFor(() => env.app.mqtt.jumlahKlien === 1);
    await vi_waitFor(() => env.app.mqtt.jumlahBelumLogin === 0);
    expect(env.app.mqtt.jumlahSoket).toBe(1);
    for (let i = 0; i < 60; i++) {
      const x = bukaMentah(env, `203.0.113.${i + 1}`);
      await new Promise<void>((s) => x.once("open", () => s()));
    }
    expect(env.app.mqtt.jumlahBelumLogin).toBe(60);
    expect(env.app.mqtt.jumlahSoket).toBe(61);
    const b = await sambungSah(env, B);
    expect(b.c.connected).toBe(true);
    await vi_waitFor(() => env.app.mqtt.jumlahKlien === 2);
    expect(sah.c.connected).toBe(true);
    expect(env.app.mqtt.jumlahBelumLogin).toBeLessThanOrEqual(60);
    // tidak boleh menggusur berlebihan (review ulang 3.5 R-4)
    expect(env.app.mqtt.jumlahBelumLogin).toBeGreaterThanOrEqual(59);
  }, 20000);

  it("soket tanpa CONNECT diputus setelah batas waktu connect (nilai kecil di tes)", async () => {
    const env = await siapkan({ batasWaktuConnectMs: 300 });
    const w = bukaMentah(env, "198.51.100.3");
    await new Promise<void>((s) => w.once("open", () => s()));
    const mulai = Date.now();
    await new Promise<void>((s) => w.once("close", () => s()));
    expect(Date.now() - mulai).toBeLessThan(3000);
  });
});

describe("broker: catatan tolak_auth dibatasi (S2)", () => {
  it("HP dikeluarkan yang mencoba connect berkali-kali: hanya 1 baris 'dicabut'; setelah 60 dtk, satu lagi", async () => {
    const env = await siapkan();
    env.repo.cabutPerangkat(A, AWAL + 1);
    for (let i = 0; i < 6; i++) expect((await sambung(env, { clientId: A })).berhasil).toBe(false);
    let ev = peristiwa(env.repo, "tolak_auth");
    expect(ev).toHaveLength(1);
    expect(JSON.parse(ev[0]!.detail!)).toEqual({ alasan: "dicabut" });
    env.jam.t += 59_000;
    await sambung(env, { clientId: A });
    expect(peristiwa(env.repo, "tolak_auth")).toHaveLength(1);
    env.jam.t += 1_000; // total 60 dtk
    await sambung(env, { clientId: A });
    ev = peristiwa(env.repo, "tolak_auth");
    expect(ev).toHaveLength(2);
    expect(ev.every((e) => JSON.parse(e.detail!).alasan === "dicabut")).toBe(true);
  });

  it("alasan berbeda (token_salah vs dicabut) dicatat terpisah", async () => {
    const env = await siapkan();
    await sambung(env, { clientId: A, password: "f".repeat(64) });
    await sambung(env, { clientId: A, password: "f".repeat(64) });
    env.repo.cabutPerangkat(A, AWAL + 1);
    await sambung(env, { clientId: A });
    await sambung(env, { clientId: A });
    const alasan = peristiwa(env.repo, "tolak_auth").map((e) => JSON.parse(e.detail!).alasan as string).sort();
    expect(alasan).toEqual(["dicabut", "token_salah"]);
  });

  it("perangkat berbeda dengan alasan sama masing-masing dicatat", async () => {
    const env = await siapkan();
    await sambung(env, { clientId: A, password: "f".repeat(64) });
    await sambung(env, { clientId: B, password: "f".repeat(64) });
    expect(peristiwa(env.repo, "tolak_auth")).toHaveLength(2);
  });
});

describe("broker: Last Will klien yang dinonaktifkan tidak dicatat pelanggaran (R1)", () => {
  const will = (id: string) => ({ topic: topikStatus(id), payload: STATUS_OFFLINE, qos: 1 as const, retain: false });

  it("keluarkan perangkat ber-Last Will: tidak ada baris tolak_acl", async () => {
    const env = await siapkan();
    const call = await dosen(env);
    const k = await sambungSah(env, A, { will: will(A) });
    await vi_waitFor(() => env.app.mqtt.jumlahKlien === 1);
    await call("POST", `/api/dosen/perangkat/${A}/keluarkan`);
    await vi_waitFor(() => k.tertutup());
    await tunggu(200);
    expect(peristiwa(env.repo, "tolak_acl")).toHaveLength(0);
  });

  it("akhiri sesi: Last Will klien tidak dicatat sebagai tolak_acl", async () => {
    const env = await siapkan();
    const call = await dosen(env);
    const k = await sambungSah(env, A, { will: will(A) });
    await vi_waitFor(() => env.app.mqtt.jumlahKlien === 1);
    await call("POST", `/api/dosen/sesi/${SESI}/akhiri`);
    await vi_waitFor(() => k.tertutup());
    await tunggu(200);
    expect(peristiwa(env.repo, "tolak_acl")).toHaveLength(0);
  });

  it("pelanggaran ACL sungguhan tetap dicatat tolak_acl", async () => {
    const env = await siapkan();
    const k = await sambungSah(env, A);
    k.c.publish(topikTelemetri(B), "{}", { qos: 0 });
    await vi_waitFor(() => k.tertutup());
    const ev = peristiwa(env.repo, "tolak_acl");
    expect(ev).toHaveLength(1);
    expect(JSON.parse(ev[0]!.detail!)).toEqual({ alasan: "bukan_topik_sendiri" });
  });
});

describe("broker: ketahanan Aedes (R2)", () => {
  it("authorizePublish tanpa klien (null) ditolak dengan galat", async () => {
    const env = await siapkan();
    const paket = {
      cmd: "publish" as const,
      topic: topikStatus(A),
      payload: Buffer.from("{}"),
      qos: 0 as const,
      retain: false,
      dup: false,
    };
    const galat = await new Promise<Error | null | undefined>((selesai) => {
      (env.app.mqtt.aedes.authorizePublish as unknown as (c: null, p: unknown, cb: (e?: Error | null) => void) => void)(
        null,
        paket,
        (e) => selesai(e),
      );
    });
    expect(galat).toBeInstanceOf(Error);
  });

  it("event 'error' pada Aedes tidak membuat proses crash dan broker tetap melayani", async () => {
    const env = await siapkan();
    expect(() => (env.app.mqtt.aedes as unknown as EventEmitter).emit("error", new Error("x"))).not.toThrow();
    const k = await sambungSah(env, A);
    expect(k.c.connected).toBe(true);
  });
});

describe("broker: soket belum-login tertua digusur (S-A)", () => {
  it("60 soket menggantung: klien MQTT sah tetap bisa connect dan publish; yang diputus soket tertua, bukan terbaru; klien login tidak digusur", async () => {
    const env = await siapkan();
    const t = await tokenMonitor(env);
    const mon = await sambung(env, { clientId: t.monitor_id, password: t.token });
    expect(await langganan(mon, `kelas/${SESI}/#`)).toBe(1);
    await vi_waitFor(() => env.app.mqtt.jumlahKlien === 1);
    const ws: WebSocket[] = [];
    const buka = async (i: number) => {
      const w = bukaMentah(env, `203.0.113.${i + 1}`);
      await new Promise<void>((s) => w.once("open", () => s()));
      ws.push(w);
    };
    for (let i = 0; i < 60; i++) await buka(i);
    expect(env.app.mqtt.jumlahBelumLogin).toBe(60);

    const k = await sambungSah(env, A);
    k.c.publish(topikTelemetri(A), telemetriSah(0), { qos: 0 });
    await vi_waitFor(() => mon.pesan.length === 1);
    expect(mon.pesan[0]!.topic).toBe(topikTelemetri(A));
    // Hanya soket tertua (indeks 0) yang diputus.
    await vi_waitFor(() => ws[0]!.readyState === WebSocket.CLOSED);
    for (let i = 1; i < 60; i++) expect(ws[i]!.readyState, `soket ke-${i}`).toBe(WebSocket.OPEN);

    // Klien A sudah login (tidak dihitung): 59 menggantung. Tambah dua; yang kedua menggusur indeks 1.
    await buka(60);
    expect(env.app.mqtt.jumlahBelumLogin).toBe(60);
    await buka(61);
    await vi_waitFor(() => ws[1]!.readyState === WebSocket.CLOSED);
    expect(ws[2]!.readyState).toBe(WebSocket.OPEN);
    expect(ws[61]!.readyState).toBe(WebSocket.OPEN);
    expect(env.app.mqtt.jumlahBelumLogin).toBeLessThanOrEqual(60);
    // tidak boleh menggusur berlebihan (review ulang 3.5 R-4)
    expect(env.app.mqtt.jumlahBelumLogin).toBeGreaterThanOrEqual(59);

    // Klien yang sudah login tidak pernah digusur.
    expect(k.c.connected).toBe(true);
    expect(mon.c.connected).toBe(true);
    expect(env.app.mqtt.jumlahKlien).toBe(2);
  }, 30000);
});

describe("broker: hitungan soket kembali ke 0 di setiap jalur penutupan (R-A)", () => {
  const nol = async (env: Lingkungan) => {
    await vi_waitFor(
      () =>
        env.app.mqtt.jumlahSoket === 0 && env.app.mqtt.jumlahBelumLogin === 0 && env.app.mqtt.jumlahKlien === 0,
    );
  };

  it("gagal auth (token salah)", async () => {
    const env = await siapkan();
    expect((await sambung(env, { clientId: A, password: "f".repeat(64) })).berhasil).toBe(false);
    await nol(env);
  });

  it("penjaga memutus paket besar", async () => {
    const env = await siapkan();
    const w = bukaMentah(env, "198.51.100.21");
    await new Promise<void>((s) => w.once("open", () => s()));
    expect(env.app.mqtt.jumlahBelumLogin).toBe(1);
    w.send(Buffer.concat([Buffer.from([0x10]), varintMqtt(10_000_000)]));
    await nol(env);
  });

  it("connectTimeout kecil memutus soket tanpa CONNECT", async () => {
    const env = await siapkan({ batasWaktuConnectMs: 200 });
    const w = bukaMentah(env, "198.51.100.22");
    await new Promise<void>((s) => w.once("open", () => s()));
    expect(env.app.mqtt.jumlahSoket).toBe(1);
    await nol(env);
  });

  it("DISCONNECT normal", async () => {
    const env = await siapkan();
    const k = await sambungSah(env, A);
    await vi_waitFor(() => env.app.mqtt.jumlahKlien === 1);
    expect(env.app.mqtt.jumlahSoket).toBe(1);
    expect(env.app.mqtt.jumlahBelumLogin).toBe(0);
    k.c.end();
    await nol(env);
  });

  it("putus mendadak (soket dihancurkan)", async () => {
    const env = await siapkan();
    const k = await sambungSah(env, A);
    await vi_waitFor(() => env.app.mqtt.jumlahKlien === 1);
    (k.c as unknown as { stream: { destroy(): void } }).stream.destroy();
    await nol(env);
  });

  it("perangkat dikeluarkan dosen", async () => {
    const env = await siapkan();
    const call = await dosen(env);
    await sambungSah(env, A);
    await vi_waitFor(() => env.app.mqtt.jumlahKlien === 1);
    expect((await call("POST", `/api/dosen/perangkat/${A}/keluarkan`)).statusCode).toBe(204);
    await nol(env);
  });

  it("sesi berakhir", async () => {
    const env = await siapkan();
    const call = await dosen(env);
    await sambungSah(env, A);
    await sambungSah(env, B);
    await vi_waitFor(() => env.app.mqtt.jumlahKlien === 2);
    expect((await call("POST", `/api/dosen/sesi/${SESI}/akhiri`)).statusCode).toBe(200);
    await nol(env);
  });

  it("soket belum-login yang digusur S-A", async () => {
    const env = await siapkan();
    const ws: WebSocket[] = [];
    for (let i = 0; i < 61; i++) {
      const w = bukaMentah(env, `203.0.113.${i + 1}`);
      await new Promise<void>((s) => w.once("open", () => s()));
      ws.push(w);
    }
    await vi_waitFor(() => ws[0]!.readyState === WebSocket.CLOSED);
    expect(env.app.mqtt.jumlahBelumLogin).toBe(60);
    // Soket yang digusur juga harus hilang dari daftar soket server (review ulang 3.5 R-2),
    // diperiksa SEBELUM soket lain ditutup supaya kebocoran tidak tertutupi.
    await vi_waitFor(() => env.app.mqtt.jumlahSoket === 60);
    for (const w of ws) w.terminate();
    await nol(env);
  }, 20000);
});

describe("broker: CONNECT sah terbesar tetap lolos batas 2048 byte", () => {
  it("clientId/username 16 karakter, token 64 karakter, Last Will 1024 byte ke topik status sendiri: tersambung", async () => {
    const env = await siapkan();
    const id = "perangkat0123456";
    expect(id).toHaveLength(16);
    const token = buatToken();
    expect(token).toHaveLength(64);
    tokenPerangkat[id] = token;
    env.repo.tambahPerangkat({
      id,
      sesi_id: SESI,
      nama_panggilan: "Panjang",
      jenis: "hp",
      platform: "android",
      token_hash: hashToken(token),
      bergabung_pada: AWAL,
    });
    const k = await sambung(env, {
      clientId: id,
      will: { topic: topikStatus(id), payload: "w".repeat(1024), qos: 1, retain: false },
    });
    expect(k.berhasil).toBe(true);
    await vi_waitFor(() => env.app.mqtt.jumlahKlien === 1);
    expect(k.c.connected).toBe(true);
  });
});

describe("broker: tolak_auth yang diredam dihitung (R-B)", () => {
  const detailTolak = (env: Lingkungan) =>
    peristiwa(env.repo, "tolak_auth")
      .slice()
      .sort((x, y) => x.waktu - y.waktu)
      .map((e) => JSON.parse(e.detail!) as Record<string, unknown>);

  it("6 percobaan dalam semenit: 1 baris tanpa 'berulang'; baris berikutnya berulang 5; lalu tanpa berulang lagi", async () => {
    const env = await siapkan();
    env.repo.cabutPerangkat(A, AWAL + 1);
    for (let i = 0; i < 6; i++) expect((await sambung(env, { clientId: A })).berhasil).toBe(false);
    expect(detailTolak(env)).toEqual([{ alasan: "dicabut" }]);

    env.jam.t += 60_000;
    expect((await sambung(env, { clientId: A })).berhasil).toBe(false);
    expect(detailTolak(env)).toEqual([{ alasan: "dicabut" }, { alasan: "dicabut", berulang: 5 }]);

    // Tanpa percobaan di antaranya: tidak ada yang diredam, jadi tanpa field berulang.
    env.jam.t += 60_000;
    expect((await sambung(env, { clientId: A })).berhasil).toBe(false);
    const d = detailTolak(env);
    expect(d).toHaveLength(3);
    expect(d[2]).toEqual({ alasan: "dicabut" });
    expect("berulang" in d[2]!).toBe(false);
  });

  it("hitungan diredam dipisah per perangkat", async () => {
    const env = await siapkan();
    for (let i = 0; i < 3; i++) await sambung(env, { clientId: A, password: "f".repeat(64) });
    for (let i = 0; i < 2; i++) await sambung(env, { clientId: B, password: "f".repeat(64) });
    env.jam.t += 60_000;
    await sambung(env, { clientId: A, password: "f".repeat(64) });
    await sambung(env, { clientId: B, password: "f".repeat(64) });
    const per = peristiwa(env.repo, "tolak_auth").map((e) => ({
      p: e.perangkat_id,
      b: (JSON.parse(e.detail!) as { berulang?: number }).berulang,
    }));
    expect(per.filter((x) => x.p === A).map((x) => x.b ?? 0).sort()).toEqual([0, 2]);
    expect(per.filter((x) => x.p === B).map((x) => x.b ?? 0).sort()).toEqual([0, 1]);
  });
});

describe("broker: batas total koneksi maksKoneksiMqtt (R-2b)", () => {
  it("dengan batas 2: koneksi ke-3 dijawab 503; setelah satu ditutup, koneksi baru bisa masuk", async () => {
    const env = await siapkan({ maksKoneksiMqtt: 2 });
    const w1 = bukaMentah(env, "198.51.100.31");
    const w2 = bukaMentah(env, "198.51.100.32");
    await new Promise<void>((s) => w1.once("open", () => s()));
    await new Promise<void>((s) => w2.once("open", () => s()));
    expect(env.app.mqtt.jumlahSoket).toBe(2);
    expect(await kodeUpgrade(env.url, { "cf-connecting-ip": "198.51.100.33" })).toBe(503);
    expect(env.app.mqtt.jumlahSoket).toBe(2);

    w1.terminate();
    await vi_waitFor(() => env.app.mqtt.jumlahSoket === 1);
    expect(await kodeUpgrade(env.url, { "cf-connecting-ip": "198.51.100.34" })).toBe(101);
  });

  it("tanpa opsi, bawaan 300 (MAKS_KONEKSI) dan koneksi biasa diterima", async () => {
    expect(MAKS_KONEKSI).toBe(300);
    const env = await siapkan();
    expect(await kodeUpgrade(env.url, { "cf-connecting-ip": "198.51.100.35" })).toBe(101);
  });
});

describe("broker: upgrade rusak tidak menggusur soket belum-login (R-1)", () => {
  /** Kirim permintaan upgrade lewat soket TCP mentah; kembalikan baris status jawaban. */
  const upgradeMentah = (env: Lingkungan, header: Record<string, string>) =>
    new Promise<string>((selesai) => {
      const s = connectNet({ host: "127.0.0.1", port: env.port });
      const awal = ["GET /mqtt HTTP/1.1", `Host: 127.0.0.1:${env.port}`, "Connection: Upgrade", "Upgrade: websocket"];
      for (const [k, v] of Object.entries(header)) awal.push(`${k}: ${v}`);
      let data = "";
      s.on("data", (d) => {
        data += d.toString();
      });
      s.on("error", () => {});
      s.on("close", () => selesai(data.split("\r\n")[0] ?? ""));
      s.write(awal.join("\r\n") + "\r\n\r\n");
      setTimeout(() => s.destroy(), 1500).unref();
    });

  it("60 belum-login penuh: upgrade rusak (kunci/versi tidak sah) ditolak dan tidak menggusur siapa pun; upgrade sah ke-61 menggusur yang tertua", async () => {
    const env = await siapkan();
    const ws: WebSocket[] = [];
    for (let i = 0; i < 60; i++) {
      const w = bukaMentah(env, `203.0.113.${i + 1}`);
      await new Promise<void>((s) => w.once("open", () => s()));
      ws.push(w);
    }
    expect(env.app.mqtt.jumlahBelumLogin).toBe(60);

    const kunciRusak = await upgradeMentah(env, {
      "Sec-WebSocket-Key": "bukan-kunci-sah",
      "Sec-WebSocket-Version": "13",
      "Sec-WebSocket-Protocol": "mqtt",
      "cf-connecting-ip": "198.51.100.41",
    });
    expect(kunciRusak).toMatch(/^HTTP\/1\.1 400/);
    const versiSalah = await upgradeMentah(env, {
      "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
      "Sec-WebSocket-Version": "7",
      "Sec-WebSocket-Protocol": "mqtt",
      "cf-connecting-ip": "198.51.100.42",
    });
    expect(versiSalah).toMatch(/^HTTP\/1\.1 400/);

    await tunggu(100);
    expect(env.app.mqtt.jumlahBelumLogin).toBe(60);
    expect(env.app.mqtt.jumlahSoket).toBe(60);
    expect(ws[0]!.readyState).toBe(WebSocket.OPEN);

    expect(await kodeUpgrade(env.url, { "cf-connecting-ip": "203.0.113.201" })).toBe(101);
    await vi_waitFor(() => ws[0]!.readyState === WebSocket.CLOSED);
    expect(ws[1]!.readyState).toBe(WebSocket.OPEN);
    expect(env.app.mqtt.jumlahBelumLogin).toBe(60);
  }, 20000);
});

describe("broker: bersihkanBerkala menulis hitungan yang tertunda (R-3)", () => {
  const detailTolak = (env: Lingkungan) =>
    peristiwa(env.repo, "tolak_auth")
      .slice()
      .sort((x, y) => x.waktu - y.waktu || x.id - y.id)
      .map((e) => JSON.parse(e.detail!) as Record<string, unknown>);

  it("token salah 4× dalam semenit, jam maju 60 dtk, bersihkan: baris kedua berulang 3; percobaan berikutnya tanpa berulang", async () => {
    const env = await siapkan();
    for (let i = 0; i < 4; i++) {
      expect((await sambung(env, { clientId: A, password: "f".repeat(64) })).berhasil).toBe(false);
    }
    expect(detailTolak(env)).toEqual([{ alasan: "token_salah" }]);

    env.jam.t += 60_000;
    env.app.mqtt.bersihkanBerkala();
    expect(detailTolak(env)).toEqual([{ alasan: "token_salah" }, { alasan: "token_salah", berulang: 3 }]);

    // Dipanggil lagi: tidak menulis ganda.
    env.app.mqtt.bersihkanBerkala();
    expect(peristiwa(env.repo, "tolak_auth")).toHaveLength(2);

    expect((await sambung(env, { clientId: A, password: "f".repeat(64) })).berhasil).toBe(false);
    const d = detailTolak(env);
    expect(d).toHaveLength(3);
    expect("berulang" in d[2]!).toBe(false);
  });

  it("bersihkan sebelum 60 detik tidak menulis apa-apa", async () => {
    const env = await siapkan();
    for (let i = 0; i < 3; i++) await sambung(env, { clientId: A, password: "f".repeat(64) });
    env.jam.t += 59_000;
    env.app.mqtt.bersihkanBerkala();
    expect(detailTolak(env)).toEqual([{ alasan: "token_salah" }]);
  });
});

describe("broker: ingest telemetri dan status (3.6)", () => {
  const baris = (env: Lingkungan, id: string) =>
    env.db.prepare("SELECT * FROM jendela_aktivitas WHERE perangkat_id = ? ORDER BY id").all(id) as Array<
      Record<string, number | string | null>
    >;
  const statusDb = (env: Lingkungan, id: string) => env.repo.ambilPerangkat(id)!.status;
  const monitorSesi = async (env: Lingkungan) => {
    const t = await tokenMonitor(env);
    const mon = await sambung(env, { clientId: t.monitor_id, password: t.token });
    expect(await langganan(mon, `kelas/${SESI}/#`)).toBe(1);
    return mon;
  };

  it("telemetri sah: setelah flush ada baris di jendela_aktivitas dengan jam server dan panjang payload", async () => {
    const env = await siapkan();
    const k = await sambungSah(env, A);
    const isi = telemetriSah(0, { activity: "jalan", steps: 3 });
    env.jam.t = AWAL + 4321; // jam server, berbeda dari ts HP
    k.c.publish(topikTelemetri(A), isi, { qos: 0 });
    await vi_waitFor(() => env.app.mqtt.ingest.panjangAntrean === 1);
    env.app.mqtt.ingest.flush();
    const b = baris(env, A);
    expect(b).toHaveLength(1);
    expect(b[0]).toMatchObject({
      sesi_id: SESI,
      seq: 0,
      ts_perangkat: AWAL,
      diterima_pada: AWAL + 4321,
      bytes_terkirim: Buffer.byteLength(isi),
      aktivitas: "jalan",
      langkah: 3,
    });
    expect(env.repo.ambilPerangkat(A)!.terakhir_terlihat).toBe(AWAL + 4321);
  });

  it("tanpa flush manual, penulis berkala menulis ke DB dalam beberapa detik", async () => {
    const env = await siapkan();
    const k = await sambungSah(env, A);
    k.c.publish(topikTelemetri(A), telemetriSah(0), { qos: 0 });
    await vi.waitFor(() => {
      if (baris(env, A).length !== 1) throw new Error("belum ditulis");
    }, { timeout: 4000, interval: 50 });
  }, 10000);

  it("telemetri tidak sah: klien TIDAK diputus, monitor tidak menerimanya, tercatat tolak_skema; pesan sah berikutnya lolos", async () => {
    const env = await siapkan();
    const mon = await monitorSesi(env);
    const k = await sambungSah(env, A);
    k.c.publish(topikTelemetri(A), '{"x":1}', { qos: 0 });
    await vi_waitFor(() => peristiwa(env.repo, "tolak_skema").length === 1);
    expect(JSON.parse(peristiwa(env.repo, "tolak_skema")[0]!.detail!)).toEqual({ alasan: "skema", path: "v" });
    k.c.publish(topikTelemetri(A), "bukan json {", { qos: 0 });
    k.c.publish(topikTelemetri(A), telemetriSah(0, { steps: "x" }), { qos: 0 });
    // pesan sah berikutnya menjadi penanda bahwa semua pesan sebelumnya sudah diproses
    k.c.publish(topikTelemetri(A), telemetriSah(1), { qos: 0 });
    await vi_waitFor(() => mon.pesan.length >= 1);
    await tunggu(100);
    expect(mon.pesan).toHaveLength(1);
    expect(JSON.parse(mon.pesan[0]!.isi)).toMatchObject({ seq: 1 });
    expect(k.c.connected).toBe(true);
    expect(k.tertutup()).toBe(false);
    expect(peristiwa(env.repo, "tolak_acl")).toHaveLength(0);
    expect(env.app.mqtt.jumlahKlien).toBe(2); // perangkat + monitor
  });

  it("status tidak sah dari perangkat tidak diteruskan ke monitor", async () => {
    const env = await siapkan();
    const mon = await monitorSesi(env);
    const k = await sambungSah(env, A);
    k.c.publish(topikStatus(A), '{"state":"offline"}', { qos: 1 }); // tanpa v:1
    await vi_waitFor(() => peristiwa(env.repo, "tolak_skema").length === 1);
    await tunggu(100);
    expect(mon.pesan.filter((p) => p.topic === topikStatus(A))).toHaveLength(0);
    expect(k.c.connected).toBe(true);
  });

  it("banjir lebih dari 40 pesan: kelebihannya ditolak tolak_rate, klien tetap tersambung", async () => {
    const env = await siapkan();
    const mon = await monitorSesi(env);
    const k = await sambungSah(env, A);
    for (let i = 0; i < 60; i++) k.c.publish(topikTelemetri(A), telemetriSah(i), { qos: 0 });
    await vi_waitFor(() => peristiwa(env.repo, "tolak_rate").length >= 1);
    await vi_waitFor(() => mon.pesan.length === 40);
    await tunggu(150);
    expect(mon.pesan).toHaveLength(40); // jam beku: tidak ada isi ulang ember
    expect(env.app.mqtt.ingest.panjangAntrean).toBe(40);
    expect(JSON.parse(peristiwa(env.repo, "tolak_rate")[0]!.detail!)).toEqual({ alasan: "pesan" });
    expect(k.c.connected).toBe(true);
    expect(k.tertutup()).toBe(false);
  });

  it("perangkat tidak bisa memakai topik telemetri perangkat lain, dan ingest tidak mencatat apa pun untuk korban", async () => {
    const env = await siapkan();
    const k = await sambungSah(env, A);
    k.c.publish(topikTelemetri(B), telemetriSah(0), { qos: 0 });
    await vi_waitFor(() => k.tertutup());
    expect(peristiwa(env.repo, "tolak_acl")).toHaveLength(1);
    expect(env.app.mqtt.ingest.panjangAntrean).toBe(0);
    expect(env.app.mqtt.ingest.ambilKeadaan(B)).toBeUndefined();
  });

  it("status DB: online saat tersambung, offline saat putus mendadak", async () => {
    const env = await siapkan();
    const k = await sambungSah(env, A);
    await vi_waitFor(() => statusDb(env, A) === "online");
    expect(peristiwa(env.repo, "online")).toHaveLength(1);
    (k.c as unknown as { stream: { destroy(): void } }).stream.destroy();
    await vi_waitFor(() => statusDb(env, A) === "offline"); // DB berubah seketika
    // peristiwa offline diredam 30 dtk (T1); baris sisa ditulis oleh pembersih berkala
    expect(peristiwa(env.repo, "offline")).toHaveLength(0);
    env.jam.t += 30_000;
    env.app.mqtt.bersihkanBerkala();
    expect(peristiwa(env.repo, "offline")).toHaveLength(1);
    expect(peristiwa(env.repo, "online")).toHaveLength(1);
  });

  it("putus mendadak dengan Last Will sah: status offline hanya tercatat sekali", async () => {
    const env = await siapkan();
    const k = await sambungSah(env, A, {
      will: { topic: topikStatus(A), payload: STATUS_OFFLINE, qos: 1, retain: false },
    });
    await vi_waitFor(() => statusDb(env, A) === "online");
    (k.c as unknown as { stream: { destroy(): void } }).stream.destroy();
    await vi_waitFor(() => statusDb(env, A) === "offline");
    await tunggu(150);
    env.jam.t += 30_000;
    env.app.mqtt.bersihkanBerkala();
    expect(peristiwa(env.repo, "offline")).toHaveLength(1);
  });

  it("koneksi kedua ber-ID sama (takeover): status akhir DB 'online', Last Will koneksi lama tidak diteruskan dan tidak menimpa", async () => {
    const env = await siapkan();
    const mon = await monitorSesi(env);
    const k1 = await sambungSah(env, A, {
      will: { topic: topikStatus(A), payload: STATUS_OFFLINE, qos: 1, retain: false },
    });
    await vi_waitFor(() => statusDb(env, A) === "online");
    const k2 = await sambungSah(env, A);
    await vi_waitFor(() => k1.tertutup());
    await tunggu(300);
    expect(k2.c.connected).toBe(true);
    expect(statusDb(env, A)).toBe("online");
    expect(env.app.mqtt.ingest.ambilKeadaan(A)!.status).toBe("online");
    // Peristiwa terakhir (id terbesar) harus "online": Last Will/putusnya koneksi lama tidak menimpa.
    expect(env.repo.peristiwaTerbaru(SESI, 50)[0]!.jenis).toBe("online");
    expect(mon.pesan.filter((p) => p.topic === topikStatus(A))).toHaveLength(0);
    expect(peristiwa(env.repo, "tolak_acl")).toHaveLength(0);
    expect(env.app.mqtt.jumlahKlien).toBe(2); // monitor + koneksi baru perangkat
    // Koneksi baru kemudian putus: baru sekarang status menjadi offline.
    (k2.c as unknown as { stream: { destroy(): void } }).stream.destroy();
    await vi_waitFor(() => statusDb(env, A) === "offline");
  });

  it("takeover: peristiwa status perangkat tepat [online] saja (tanpa offline di tengah), status DB online", async () => {
    const env = await siapkan();
    await sambungSah(env, A);
    await vi_waitFor(() => statusDb(env, A) === "online");
    const k2 = await sambungSah(env, A);
    await vi_waitFor(() => env.app.mqtt.jumlahKlien === 1);
    await tunggu(300);
    expect(k2.c.connected).toBe(true);
    const status = env.repo
      .peristiwaTerbaru(SESI, 100)
      .filter((e) => e.perangkat_id === A && ["online", "offline", "latar"].includes(e.jenis));
    expect(status.map((e) => e.jenis)).toEqual(["online"]);
    expect(statusDb(env, A)).toBe("online");
  });

  it("setelah takeover, koneksi baru putus mendadak: DB offline dengan tepat satu peristiwa offline", async () => {
    const env = await siapkan();
    await sambungSah(env, A);
    await vi_waitFor(() => statusDb(env, A) === "online");
    const k2 = await sambungSah(env, A);
    await vi_waitFor(() => env.app.mqtt.jumlahKlien === 1);
    await tunggu(200);
    (k2.c as unknown as { stream: { destroy(): void } }).stream.destroy();
    await vi_waitFor(() => statusDb(env, A) === "offline");
    await tunggu(200);
    env.jam.t += 30_000;
    env.app.mqtt.bersihkanBerkala();
    expect(peristiwa(env.repo, "offline")).toHaveLength(1);
    expect(peristiwa(env.repo, "online")).toHaveLength(1);
  });

  it("perangkat dikeluarkan: ingest melupakan keadaannya dan status tidak kembali online", async () => {
    const env = await siapkan();
    const call = await dosen(env);
    const k = await sambungSah(env, A);
    await vi_waitFor(() => statusDb(env, A) === "online");
    k.c.publish(topikTelemetri(A), telemetriSah(0), { qos: 0 });
    await vi_waitFor(() => env.app.mqtt.ingest.ambilKeadaan(A)?.telemetriTerakhir != null);
    expect((await call("POST", `/api/dosen/perangkat/${A}/keluarkan`)).statusCode).toBe(204);
    await vi_waitFor(() => k.tertutup());
    await tunggu(150);
    expect(env.app.mqtt.ingest.ambilKeadaan(A)).toBeUndefined();
    expect(env.repo.ambilPerangkat(A)!.dicabut_pada).not.toBeNull();
    expect(statusDb(env, A)).toBe("offline"); // dicabut → offline, dan koneksi yang putus tidak mengubahnya lagi
  });

  it("app.close() menulis sisa antrean ingest ke DB", async () => {
    const env = await siapkan();
    const k = await sambungSah(env, A);
    k.c.publish(topikTelemetri(A), telemetriSah(0), { qos: 0 });
    await vi_waitFor(() => env.app.mqtt.ingest.panjangAntrean === 1);
    expect(baris(env, A)).toHaveLength(0);
    const a = app!;
    app = null;
    await a.close();
    expect(baris(env, A)).toHaveLength(1);
  }, 15000);

  it("sesi berakhir: antrean ditulis, perangkat offline, keadaan ingest dilupakan", async () => {
    const env = await siapkan();
    const call = await dosen(env);
    const k = await sambungSah(env, A);
    k.c.publish(topikTelemetri(A), telemetriSah(0), { qos: 0 });
    await vi_waitFor(() => env.app.mqtt.ingest.panjangAntrean === 1);
    expect((await call("POST", `/api/dosen/sesi/${SESI}/akhiri`)).statusCode).toBe(200);
    expect(baris(env, A)).toHaveLength(1);
    expect(statusDb(env, A)).toBe("offline");
    expect(env.app.mqtt.ingest.ambilKeadaan(A)).toBeUndefined();
  });

  it("hapus sesi: tidak ada galat penulisan, baris sesi yang dihapus dibuang", async () => {
    const env = await siapkan();
    const call = await dosen(env);
    const k = await sambungSah(env, A);
    k.c.publish(topikTelemetri(A), telemetriSah(0), { qos: 0 });
    await vi_waitFor(() => env.app.mqtt.ingest.panjangAntrean === 1);
    expect((await call("DELETE", `/api/dosen/sesi/${SESI}`)).statusCode).toBe(204);
    expect(env.app.mqtt.ingest.panjangAntrean).toBe(0);
    expect(env.app.mqtt.ingest.dibuang).toBe(1);
    await vi_waitFor(() => k.tertutup());
  });
});

describe("broker: perbaikan review 3.6", () => {
  const statusDb = (env: Lingkungan, id: string) => env.repo.ambilPerangkat(id)!.status;
  const detailPeristiwa = (env: Lingkungan, jenis: string) =>
    peristiwa(env.repo, jenis).map((e) => JSON.parse(e.detail ?? "null") as unknown);

  it("T2: banjir lebih dari 200 PUBLISH cepat: klien diputus, tercatat tolak_rate 'putus', bukan tolak_acl", async () => {
    const env = await siapkan();
    const k = await sambungSah(env, A);
    for (let i = 0; i < 260; i++) k.c.publish(topikTelemetri(A), "x", { qos: 0 });
    await vi_waitFor(() => k.tertutup());
    expect(detailPeristiwa(env, "tolak_rate")).toContainEqual({ alasan: "putus" });
    expect(peristiwa(env.repo, "tolak_acl")).toHaveLength(0);
    await vi_waitFor(() => statusDb(env, A) === "offline");
  });

  it("T2: banjir 41-200 PUBLISH tidak memutus klien (hanya tolak_rate 'pesan')", async () => {
    const env = await siapkan();
    const k = await sambungSah(env, A);
    for (let i = 0; i < 100; i++) k.c.publish(topikTelemetri(A), "x", { qos: 0 });
    await vi_waitFor(() => peristiwa(env.repo, "tolak_skema").length >= 1);
    await vi_waitFor(() => peristiwa(env.repo, "tolak_rate").length >= 1);
    await tunggu(200);
    expect(k.c.connected).toBe(true);
    expect(detailPeristiwa(env, "tolak_rate")).toEqual([{ alasan: "pesan" }]);
  });

  it("T5: koneksi pengganti yang tidak pernah siap: status DB menjadi offline setelah batas waktu connect", async () => {
    const env = await siapkan({ batasWaktuConnectMs: 600 });
    const k1 = await sambungSah(env, A);
    await vi_waitFor(() => statusDb(env, A) === "online");
    // Koneksi kedua lolos autentikasi, tetapi sesi diakhiri sebelum clientReady → ditutup tanpa pernah siap.
    const aedes = env.app.mqtt.aedes;
    const asli = aedes.authenticate;
    aedes.authenticate = ((c: { id: string }, u: unknown, p: unknown, cb: (e: Error | null, ok?: boolean) => void) =>
      (asli as unknown as (...a: unknown[]) => void).call(aedes, c, u, p, (e: Error | null, ok?: boolean) => {
        if (!e && ok) env.repo.akhiriSesi(SESI, AWAL + 1);
        cb(e, ok);
      })) as unknown as typeof aedes.authenticate;
    await sambung(env, { clientId: A });
    await vi_waitFor(() => k1.tertutup());
    await vi_waitFor(() => statusDb(env, A) === "offline");
    expect(env.app.mqtt.jumlahKlien).toBe(0);
  });

  it("T5: takeover sukses tetap online, tanpa offline, bahkan setelah batas waktu connect lewat", async () => {
    const env = await siapkan({ batasWaktuConnectMs: 300 });
    const k1 = await sambungSah(env, A);
    await vi_waitFor(() => statusDb(env, A) === "online");
    const k2 = await sambungSah(env, A);
    await vi_waitFor(() => k1.tertutup());
    await tunggu(800);
    expect(k2.c.connected).toBe(true);
    expect(statusDb(env, A)).toBe("online");
    env.jam.t += 60_000;
    env.app.mqtt.bersihkanBerkala();
    expect(peristiwa(env.repo, "offline")).toHaveLength(0);
  });

  it("T6: server baru dengan perangkat 'online' sisa proses lama: setelah ready semuanya offline", async () => {
    const env = await siapkan({
      sebelumListen: (repo) => {
        repo.perbaruiStatusPerangkat(A, "online", AWAL);
        repo.perbaruiStatusPerangkat(B, "latar", AWAL);
      },
    });
    expect(statusDb(env, A)).toBe("offline");
    expect(statusDb(env, B)).toBe("offline");
  });

  it("T6: akhiri sesi meng-offline-kan perangkat yang tidak ada di memori ingest", async () => {
    const env = await siapkan();
    const call = await dosen(env);
    env.repo.perbaruiStatusPerangkat(B, "online", AWAL); // tidak pernah tersambung ke broker ini
    expect(env.app.mqtt.ingest.ambilKeadaan(B)).toBeUndefined();
    expect((await call("POST", `/api/dosen/sesi/${SESI}/akhiri`)).statusCode).toBe(200);
    expect(statusDb(env, B)).toBe("offline");
  });

  it("T9: ingest.terima melempar galat: klien tidak diputus, monitor tidak menerima pesan itu, broker tetap berjalan", async () => {
    const env = await siapkan();
    const t = await tokenMonitor(env);
    const mon = await sambung(env, { clientId: t.monitor_id, password: t.token });
    expect(await langganan(mon, `kelas/${SESI}/#`)).toBe(1);
    const k = await sambungSah(env, A);
    const spy = vi.spyOn(env.app.mqtt.ingest, "terima").mockImplementation(() => {
      throw new Error("galat tak terduga");
    });
    k.c.publish(topikTelemetri(A), telemetriSah(0), { qos: 0 });
    await vi_waitFor(() => spy.mock.calls.length === 1);
    await tunggu(150);
    expect(mon.pesan).toHaveLength(0);
    expect(k.c.connected).toBe(true);
    expect(k.tertutup()).toBe(false);
    spy.mockRestore();
    k.c.publish(topikTelemetri(A), telemetriSah(1), { qos: 0 });
    await vi_waitFor(() => mon.pesan.length === 1);
    expect(JSON.parse(mon.pesan[0]!.isi)).toMatchObject({ seq: 1 });
  });

  it("U4: galat ingest berulang hanya dicatat 1 kali per menit; log berikutnya membawa 'berulang'; klien tidak diputus", async () => {
    const env = await siapkan();
    const k = await sambungSah(env, A);
    const logGalat = vi.spyOn(env.app.log, "error");
    const spy = vi.spyOn(env.app.mqtt.ingest, "terima").mockImplementation(() => {
      throw new Error("galat tak terduga");
    });
    for (let i = 0; i < 5; i++) k.c.publish(topikTelemetri(A), telemetriSah(i), { qos: 0 });
    await vi_waitFor(() => spy.mock.calls.length === 5);
    await tunggu(100);
    const galatIngest = () =>
      logGalat.mock.calls.filter((c) => c[1] === "galat ingest").map((c) => c[0] as { berulang: number });
    expect(galatIngest()).toHaveLength(1);
    expect(galatIngest()[0]!.berulang).toBe(0);
    expect(k.c.connected).toBe(true);
    expect(k.tertutup()).toBe(false);
    // setelah semenit: sisa hitungan (4 yang diredam) dicatat oleh pembersihan berkala
    env.jam.t += 60_000;
    env.app.mqtt.bersihkanBerkala();
    expect(galatIngest()).toHaveLength(2);
    expect(galatIngest()[1]!.berulang).toBe(4);
    // galat baru sesudah selang: dicatat lagi (tanpa sisa)
    k.c.publish(topikTelemetri(A), telemetriSah(9), { qos: 0 });
    await vi_waitFor(() => spy.mock.calls.length === 6);
    await tunggu(100);
    expect(galatIngest()).toHaveLength(3);
    expect(galatIngest()[2]!.berulang).toBe(0);
    expect(k.c.connected).toBe(true);
  });

  it("U4: banjir pesan (ember keras habis) memutus klien dan tidak menimbulkan galat broker ganda", async () => {
    const env = await siapkan();
    const k = await sambungSah(env, A);
    const logGalat = vi.spyOn(env.app.log, "error");
    vi.spyOn(env.app.mqtt.ingest, "terima").mockImplementation(() => ({
      ok: false,
      jenis: "tolak_rate",
      alasan: "putus",
      putus: true,
    }));
    k.c.publish(topikTelemetri(A), telemetriSah(0), { qos: 0 });
    await vi_waitFor(() => k.tertutup());
    expect(logGalat.mock.calls.filter((c) => c[1] === "galat ingest")).toHaveLength(0);
    expect(env.app.server.listening).toBe(true);
  });
});

describe("broker: ember paket per koneksi (U3)", () => {
  it("banjir PINGREQ memutus koneksi, lalu klien lain tetap bisa tersambung", async () => {
    const env = await siapkan();
    const k = await sambungSah(env, A);
    // Jam aplikasi dibekukan di AWAL, jadi ember tidak terisi ulang: 300 paket pertama lolos
    // (termasuk CONNECT), sisanya memutus koneksi.
    const ping = Buffer.from([0xc0, 0x00]);
    const stream = (k.c as unknown as { stream: { write(b: Buffer): void } }).stream;
    for (let i = 0; i < 400; i++) stream.write(ping);
    await vi_waitFor(() => k.tertutup());
    const k2 = await sambungSah(env, B);
    expect(k2.c.connected).toBe(true);
  });
});

// ---------------------------------------------------------------------------

/** Varint panjang sisa MQTT. */
function varintMqtt(n: number): Buffer {
  const o: number[] = [];
  do {
    let b = n % 128;
    n = Math.floor(n / 128);
    if (n > 0) b |= 0x80;
    o.push(b);
  } while (n > 0);
  return Buffer.from(o);
}

/** Paket CONNECT MQTT 3.1.1 dengan username/password, clean session, keepalive 30. */
function paketConnect(id: string, token: string): Buffer {
  const str = (s: string) => {
    const b = Buffer.from(s);
    return Buffer.concat([Buffer.from([b.length >> 8, b.length & 0xff]), b]);
  };
  const sisa = Buffer.concat([
    str("MQTT"),
    Buffer.from([4, 0xc2, 0, 30]),
    str(id),
    str(id),
    str(token),
  ]);
  return Buffer.concat([Buffer.from([0x10]), varintMqtt(sisa.length), sisa]);
}

/** WebSocket mentah (subprotokol mqtt) dengan IP Cloudflare tertentu agar tidak berbagi ember. */
function bukaMentah(env: Lingkungan, ip: string): WebSocket {
  const w = new WebSocket(env.url, "mqtt", { headers: { "cf-connecting-ip": ip } });
  w.on("error", () => {});
  wsTerbuka.push(w);
  return w;
}

async function tokenMonitor(env: Lingkungan) {
  const call = await dosen(env);
  const res = await call("POST", "/api/dosen/monitor-token");
  expect(res.statusCode).toBe(201);
  return skemaMonitorTokenJawaban.parse(res.json());
}

/** Apakah broker masih menyimpan pesan retained BERISI untuk topik ini? */
async function adaRetained(env: Lingkungan, topik: string): Promise<boolean> {
  // Tipe Aedes tidak mencantumkan `persistence`, padahal ada (dokumentasi Aedes).
  const { persistence } = env.app.mqtt.aedes as unknown as {
    persistence: { createRetainedStreamCombi(pola: string[]): AsyncIterable<unknown> };
  };
  const aliran = persistence.createRetainedStreamCombi([topik]);
  let ada = false;
  for await (const paket of aliran as AsyncIterable<{ topic: string; payload: Buffer }>) {
    if (paket.topic === topik && paket.payload.length > 0) ada = true;
  }
  return ada;
}

/** Mencoba upgrade WebSocket; kembalikan kode HTTP (101 bila berhasil). */
function kodeUpgrade(url: string, headers: Record<string, string> = {}): Promise<number> {
  return new Promise((selesai) => {
    const w = new WebSocket(url, "mqtt", { headers });
    wsTerbuka.push(w);
    w.on("unexpected-response", (_req, res) => selesai(res.statusCode ?? 0));
    w.on("open", () => selesai(101));
    w.on("error", () => {});
  });
}

describe("broker: penghitung metrik (3.7a)", () => {
  it("pesan dan byte masuk dihitung untuk publish telemetri sah; pesan diteruskan ke monitor dihitung", async () => {
    const env = await siapkan();
    const t = await tokenMonitor(env);
    const mon = await sambung(env, { clientId: t.monitor_id, password: t.token });
    await langganan(mon, `kelas/${SESI}/#`);
    const k = await sambungSah(env, A);
    env.app.mqtt.penghitung.ambil(SESI); // buang hitungan dari proses connect
    const isi = telemetriSah(0);
    k.c.publish(topikTelemetri(A), isi, { qos: 0 });
    await vi_waitFor(() => mon.pesan.length === 1);
    const a = env.app.mqtt.penghitung.ambil(SESI);
    expect(a.pesanMasuk).toBe(1);
    expect(a.byteMasuk).toBe(Buffer.byteLength(isi));
    expect(a.pesanKeluar).toBe(1);
    expect(a.sampel).toBe(100);
    expect(a.byteMentah).toBe(4800);
    expect(a.ditolak).toEqual({ acl: 0, schema: 0, rate: 0 });
    expect(a.waktuProsesP50).toBeGreaterThanOrEqual(0);
  });

  it("publish ke topik perangkat lain: tolak acl dihitung, bukan pesan masuk", async () => {
    const env = await siapkan();
    const k = await sambungSah(env, A);
    env.app.mqtt.penghitung.ambil(SESI);
    k.c.publish(topikTelemetri(B), telemetriSah(0), { qos: 0 });
    await vi_waitFor(() => k.tertutup());
    const a = env.app.mqtt.penghitung.ambil(SESI);
    expect(a.ditolak.acl).toBe(1);
    expect(a.pesanMasuk).toBe(0);
    expect(a.pesanKeluar).toBe(0);
  });

  it("payload ditolak skema: dihitung masuk dan tolak schema, tetapi TIDAK dihitung diteruskan", async () => {
    const env = await siapkan();
    const t = await tokenMonitor(env);
    const mon = await sambung(env, { clientId: t.monitor_id, password: t.token });
    await langganan(mon, `kelas/${SESI}/#`);
    const k = await sambungSah(env, A);
    env.app.mqtt.penghitung.ambil(SESI);
    k.c.publish(topikTelemetri(A), "{}", { qos: 0 });
    k.c.publish(topikTelemetri(A), telemetriSah(1), { qos: 0 }); // penanda: pesan rusak sudah diproses
    await vi_waitFor(() => mon.pesan.length === 1);
    expect(mon.pesan[0]!.isi).toBe(diMonitor(telemetriSah(1)));
    const a = env.app.mqtt.penghitung.ambil(SESI);
    expect(a.pesanMasuk).toBe(2);
    expect(a.ditolak.schema).toBe(1);
    expect(a.pesanKeluar).toBe(1);
  });
});

describe("broker: monitor selalu QoS 0 (D5, temuan S1)", () => {
  /** Klien yang juga mencatat QoS paket yang sampai. */
  const catatQos = (k: Klien) => {
    const qos: number[] = [];
    k.c.on("message", (_t, _p, paket) => qos.push(paket.qos));
    return qos;
  };

  // TEMUAN: Aedes mengisi SUBACK dari QoS yang DIMINTA klien, bukan dari QoS yang dikembalikan
  // authorizeSubscribe (subscribe.js: SubState.granted = sub.qos asli). Langganan sebenarnya QoS 0
  // (lihat tes di bawah), tetapi SUBACK melaporkan 1. Tes ini mengharapkan SUBACK jujur (0);
  // `it.fails` = lulus selama perilaku itu belum diperbaiki, dan akan memberi tahu bila sudah.
  it.fails("SUBACK monitor yang meminta QoS 1 melaporkan QoS 0 (saat ini Aedes melaporkan 1)", async () => {
    const env = await siapkan();
    const t = await tokenMonitor(env);
    const mon = await sambungSah(env, t.monitor_id, { password: t.token });
    expect(await langganan(mon, `kelas/${SESI}/#`, 1)).toBe(0);
  });

  // R2 (review 3.7c): `it.fails` di atas juga "lulus" bila gagal karena sebab lain (mis. waktu habis).
  // Tes biasa ini memeriksa perilaku Aedes SEKARANG secara langsung. Ubah bila Aedes diperbaiki.
  it("SUBACK monitor yang meminta QoS 1 saat ini berisi 1 (perilaku Aedes; pengiriman tetap QoS 0)", async () => {
    const env = await siapkan();
    const t = await tokenMonitor(env);
    const mon = await sambungSah(env, t.monitor_id, { password: t.token });
    expect(await langganan(mon, `kelas/${SESI}/#`, 1)).toBe(1);
  });

  it("R1: pesan retained yang diterbitkan dengan QoS 1 disimpan dan dikirim ke monitor sebagai QoS 0", async () => {
    const env = await siapkan();
    env.app.mqtt.terbitkan(topikSesi(SESI, "siaran"), { v: 1, ts: AWAL, type: "uji" }, 1, true);
    const t = await tokenMonitor(env);
    const mon = await sambungSah(env, t.monitor_id, { password: t.token });
    const qos = catatQos(mon);
    await langganan(mon, `kelas/${SESI}/#`, 1);
    await vi_waitFor(() => mon.pesan.length >= 1);
    expect(qos[0]).toBe(0);
  });

  it("monitor yang meminta QoS 1 menerima siaran QoS 1 sebagai QoS 0, dan tidak menerima perintah HP (R-A 3.8c)", async () => {
    const env = await siapkan();
    const t = await tokenMonitor(env);
    const mon = await sambungSah(env, t.monitor_id, { password: t.token });
    const qos = catatQos(mon);
    await langganan(mon, `kelas/${SESI}/#`, 1);
    // Perintah diterbitkan LEBIH DULU: Aedes meneruskan berurutan, jadi bila perintah ikut
    // diteruskan, ia pasti sudah sampai saat siaran sampai.
    env.app.mqtt.terbitkan(topikPerintah(A), { v: 1, ts: AWAL, type: "uji" }, 1);
    env.app.mqtt.terbitkan(topikSesi(SESI, "siaran"), { v: 1, ts: AWAL, type: "uji" }, 1);
    await vi_waitFor(() => mon.pesan.length >= 1);
    await tunggu(100);
    expect(mon.pesan.map((p) => p.topic)).toEqual([topikSesi(SESI, "siaran")]);
    expect(qos).toEqual([0]);
  });

  it("R-A 3.8c: pesan dosen ke satu HP sampai ke HP itu tetapi tidak ke monitor", async () => {
    const env = await siapkan();
    const t = await tokenMonitor(env);
    const mon = await sambungSah(env, t.monitor_id, { password: t.token });
    await langganan(mon, `kelas/${SESI}/#`, 1);
    const a = await sambungSah(env, A);
    expect(await langganan(a, topikPerintah(A), 1)).toBe(1);
    expect(env.app.mqtt.kirimPerintah(SESI, { to: A, type: "pesan", text: "Rina, simpan HP-nya" })).toBe(1);
    env.app.mqtt.terbitkan(topikSesi(SESI, "siaran"), { v: 1, ts: AWAL, type: "uji" }, 1);
    await vi_waitFor(() => a.pesan.some((p) => p.topic === topikPerintah(A)));
    await vi_waitFor(() => mon.pesan.some((p) => p.topic === topikSesi(SESI, "siaran")));
    await tunggu(100);
    expect(mon.pesan.some((p) => p.topic === topikPerintah(A))).toBe(false);
    expect(mon.pesan.map((p) => p.isi).join("")).not.toContain("Rina");
  });

  it("perangkat tetap diberi QoS 1 untuk perintah dan siaran bila meminta QoS 1", async () => {
    const env = await siapkan();
    const k = await sambungSah(env, A);
    expect(await langganan(k, topikPerintah(A), 1)).toBe(1);
    expect(await langganan(k, topikSesi(SESI, "siaran"), 1)).toBe(1);
  });

  it("S1: monitor tetap tersambung saat 400 pesan QoS 1 diteruskan sekaligus (tanpa PUBACK menguras ember paket)", async () => {
    const env = await siapkan();
    const t = await tokenMonitor(env);
    const mon = await sambungSah(env, t.monitor_id, { password: t.token });
    await langganan(mon, `kelas/${SESI}/#`, 1);
    // Jam aplikasi dibekukan: ember paket (300) tidak terisi ulang. Dengan QoS 1, 400 PUBACK
    // akan memutus monitor; dengan QoS 0 tidak ada paket balasan sama sekali.
    // Sejak R-A (3.8c) perintah HP tidak lagi diteruskan ke monitor, jadi semuanya lewat siaran.
    for (let i = 0; i < 400; i++) {
      env.app.mqtt.terbitkan(topikSesi(SESI, "siaran"), { v: 1, ts: AWAL, i }, 1);
    }
    await vi_waitFor(() => mon.pesan.length === 400);
    expect(mon.tertutup()).toBe(false);
    expect(mon.c.connected).toBe(true);
    // Masih berfungsi: ping dijawab dan pesan berikutnya tetap sampai.
    env.app.mqtt.terbitkan(topikSesi(SESI, "siaran"), { v: 1, ts: AWAL, type: "uji" }, 1);
    await vi_waitFor(() => mon.pesan.length === 401);
    expect(mon.tertutup()).toBe(false);
  });
});

async function vi_waitFor(kondisi: () => boolean): Promise<void> {
  const { vi } = await import("vitest");
  await vi.waitFor(() => {
    if (!kondisi()) throw new Error("belum terpenuhi");
  }, OPSI_WAIT);
}

describe("broker: Agregator menyiarkan statistik dan metrik (3.7b)", () => {
  const siaranAgregator = (k: Klien, jenis: "statistik" | "metrik") =>
    k.pesan.filter((p) => p.topic === topikSesi(SESI, jenis));

  it("monitor menerima statistik dan metrik retained yang sah menurut skema dalam ~2 detik, sesudah akhiri sesi tidak ada yang baru", async () => {
    const env = await siapkan({ agregator: true });
    const call = await dosen(env);
    const t = await tokenMonitor(env);
    const mon = await sambung(env, { clientId: t.monitor_id, password: t.token });
    await langganan(mon, `kelas/${SESI}/#`);
    const k = await sambungSah(env, A);
    k.c.publish(topikTelemetri(A), telemetriSah(0, { activity: "jalan", steps: 3 }), { qos: 0 });

    await vi.waitFor(
      () => {
        if (siaranAgregator(mon, "statistik").length === 0 || siaranAgregator(mon, "metrik").length === 0) {
          throw new Error("belum ada siaran");
        }
      },
      { timeout: 2500, interval: 20 },
    );
    const stat = skemaStatistik.parse(JSON.parse(siaranAgregator(mon, "statistik").at(-1)!.isi));
    const metrik = skemaMetrik.parse(JSON.parse(siaranAgregator(mon, "metrik").at(-1)!.isi));
    expect(stat.challenge).toBeNull();
    expect(metrik.l3.rules_fired).toBe(0);
    // Dua klien (HP + monitor) tersambung di sesi ini.
    expect(metrik.l4.subscribers).toBe(2);

    // Pesan disimpan sebagai retained: pelanggan baru langsung menerimanya.
    expect(await adaRetained(env, topikSesi(SESI, "statistik"))).toBe(true);
    expect(await adaRetained(env, topikSesi(SESI, "metrik"))).toBe(true);

    // Akhiri sesi: retained dihapus dan tidak ada statistik/metrik baru sesudahnya.
    expect((await call("POST", `/api/dosen/sesi/${SESI}/akhiri`)).statusCode).toBe(200);
    await vi_waitFor(() => k.tertutup() && mon.tertutup());
    await tunggu(1300); // lebih dari satu selang agregasi
    expect(await adaRetained(env, topikSesi(SESI, "statistik"))).toBe(false);
    expect(await adaRetained(env, topikSesi(SESI, "metrik"))).toBe(false);
    const nonKosong = (jenis: "statistik" | "metrik") => siaranAgregator(mon, jenis).filter((p) => p.isi !== "");
    const sebelum = nonKosong("statistik").length;
    await tunggu(1100);
    expect(nonKosong("statistik")).toHaveLength(sebelum);
    expect(await adaRetained(env, topikSesi(SESI, "statistik"))).toBe(false);
  }, 20000);

  it("server yang dimatikan menghentikan timer Agregator (tidak ada publish setelah tutup)", async () => {
    const env = await siapkan({ agregator: true });
    const terbit = vi.spyOn(env.app.mqtt, "terbitkan");
    await env.app.close();
    app = null;
    terbit.mockClear();
    await tunggu(1300);
    expect(terbit).not.toHaveBeenCalled();
  }, 10000);
});

describe("broker: tantangan ujung-ke-ujung (3.8b)", () => {
  const MULAI = { action: "mulai", kind: "lompat_n", target: 10, duration_s: 10 };

  /** Seperti dosen(), tetapi dengan body JSON (untuk rute tantangan). */
  async function dosenBody(env: Lingkungan) {
    const res = await env.app.inject({
      method: "POST",
      url: "/api/dosen/login",
      remoteAddress: "127.0.0.1",
      headers: { origin: ORIGIN },
      payload: { password: SANDI },
    });
    const cookie = `dosen=${res.cookies.find((x) => x.name === "dosen")!.value}`;
    return (url: string, payload?: unknown) =>
      env.app.inject({ method: "POST", url, headers: { cookie, origin: ORIGIN }, payload: payload as object | undefined });
  }
  const urlTantangan = `/api/dosen/sesi/${SESI}/tantangan`;

  /** HP tersambung dan berlangganan siaran sesi + perintah miliknya. */
  async function hpSiap(env: Lingkungan, id: string) {
    const k = await sambungSah(env, id);
    expect(await langganan(k, topikSesi(SESI, "siaran"))).toBe(1);
    expect(await langganan(k, topikPerintah(id))).toBe(1);
    return k;
  }
  const jenisPesan = (k: Klien, topik: string) =>
    k.pesan.filter((p) => p.topic === topik).map((p) => JSON.parse(p.isi) as Record<string, unknown>);
  const siaranTipe = (k: Klien, type: string) => jenisPesan(k, topikSesi(SESI, "siaran")).filter((p) => p.type === type);
  const perintahTipe = (k: Klien, id: string, type: string) =>
    jenisPesan(k, topikPerintah(id)).filter((p) => p.type === type);
  /** Telemetri lompat sah (jendela 2 dtk, paling banyak 7 lompatan). */
  const kirimLompat = (env: Lingkungan, k: Klien, id: string, seq: number, jumps: number, window_ms = 2000) =>
    k.c.publish(
      topikTelemetri(id),
      telemetriSah(seq, { ts: env.jam.t, activity: "lompat", jumps, window_ms }),
      { qos: 0 },
    );
  /** Kirim lalu tunggu server selesai memprosesnya, supaya jam palsu tidak maju sebelum pesan diproses. */
  const kirimLompatTunggu = async (env: Lingkungan, k: Klien, id: string, seq: number, jumps: number) => {
    kirimLompat(env, k, id, seq, jumps);
    await vi_waitFor(() => env.app.mqtt.ingest.ambilKeadaan(id)?.seqMaks === seq);
  };
  const tantanganDb = (env: Lingkungan) =>
    env.db.prepare("SELECT * FROM tantangan").all() as Array<{ id: string; status: string; berhasil: number | null }>;

  it("dosen mulai tantangan: HP menerima siaran tantangan_mulai yang cocok dengan jawaban REST", async () => {
    const env = await siapkan();
    const post = await dosenBody(env);
    const a = await hpSiap(env, A);
    const res = await post(urlTantangan, MULAI);
    expect(res.statusCode).toBe(201);
    await vi_waitFor(() => siaranTipe(a, "tantangan_mulai").length === 1);
    expect(siaranTipe(a, "tantangan_mulai")[0]).toMatchObject({
      type: "tantangan_mulai",
      challenge: res.json(),
    });
  });

  it("HP mencapai target lewat telemetri sah: menerima perintah tantangan_selesai rank 1 dan hasil tersimpan", async () => {
    const env = await siapkan();
    const post = await dosenBody(env);
    const a = await hpSiap(env, A);
    const id = (await post(urlTantangan, MULAI)).json().id as string;

    env.jam.t += 4000;
    await kirimLompatTunggu(env, a, A, 0, 7); // pesan pertama: plafon hanya 6 (jendela 2 dtk)
    expect(env.app.mqtt.tantangan.leaderboard(SESI, new Map([[A, "Hp0"]]), 5)).toEqual([{ nickname: "Hp0", value: 6, rank: 1 }]);
    expect(perintahTipe(a, A, "tantangan_selesai")).toHaveLength(0);
    env.jam.t += 2000;
    kirimLompat(env, a, A, 1, 7);

    await vi_waitFor(() => perintahTipe(a, A, "tantangan_selesai").length === 1);
    expect(perintahTipe(a, A, "tantangan_selesai")[0]).toMatchObject({ type: "tantangan_selesai", challenge_id: id, rank: 1 });
    expect(env.repo.hasilTantangan(id)).toEqual([
      { perangkat_id: A, progres: 10, selesai_pada: env.jam.t, peringkat: 1 },
    ]);
  });

  it("dua HP selesai berurutan: peringkat 1 lalu 2", async () => {
    const env = await siapkan();
    const post = await dosenBody(env);
    const a = await hpSiap(env, A);
    const b = await hpSiap(env, B);
    const id = (await post(urlTantangan, MULAI)).json().id as string;
    env.jam.t += 4000;
    await kirimLompatTunggu(env, a, A, 0, 7);
    await kirimLompatTunggu(env, b, B, 0, 7);
    env.jam.t += 2000;
    kirimLompat(env, a, A, 1, 7);
    await vi_waitFor(() => perintahTipe(a, A, "tantangan_selesai").length === 1);
    kirimLompat(env, b, B, 1, 7);
    await vi_waitFor(() => perintahTipe(b, B, "tantangan_selesai").length === 1);
    expect(perintahTipe(a, A, "tantangan_selesai")[0]).toMatchObject({ rank: 1 });
    expect(perintahTipe(b, B, "tantangan_selesai")[0]).toMatchObject({ rank: 2 });
    expect(env.repo.hasilTantangan(id).map((h) => [h.perangkat_id, h.peringkat])).toEqual([[A, 1], [B, 2]]);
  });

  it("T8: satu pesan berisi lompatan terbanyak tepat setelah mulai TIDAK menyelesaikan tantangan", async () => {
    // Catatan: skema telemetri membatasi satu pesan paling banyak 20 lompatan (jendela 6 dtk),
    // jadi "180 lompatan" tidak bisa lewat skema; yang diuji di sini ialah 17 lompatan (jendela 5 dtk)
    // untuk target 10. Pemotongan 180 sendiri sudah dicakup tes mesin dan ingest.
    const env = await siapkan();
    const post = await dosenBody(env);
    const a = await hpSiap(env, A);
    const id = (await post(urlTantangan, MULAI)).json().id as string;
    kirimLompat(env, a, A, 0, 17, 5000); // jam tidak maju sejak mulai
    await tunggu(150);
    expect(perintahTipe(a, A, "tantangan_selesai")).toHaveLength(0);
    expect(env.app.mqtt.tantangan.ringkasan(SESI)).toMatchObject({ id, completed: 0 });
    expect(env.repo.hasilTantangan(id)).toEqual([]);
    expect(env.app.mqtt.tantangan.leaderboard(SESI, new Map([[A, "Hp0"]]), 5)).toEqual([]);
  });

  it("waktu habis lalu tick Agregator: siaran tantangan_selesai dan status DB 'selesai'", async () => {
    const env = await siapkan();
    const post = await dosenBody(env);
    const a = await hpSiap(env, A);
    const id = (await post(urlTantangan, MULAI)).json().id as string;
    env.jam.t += 10_000;
    env.app.mqtt.agregator.tick();
    await vi_waitFor(() => siaranTipe(a, "tantangan_selesai").length === 1);
    expect(siaranTipe(a, "tantangan_selesai")[0]).toMatchObject({ challenge_id: id });
    expect(tantanganDb(env)).toMatchObject([{ id, status: "selesai" }]);
    expect(peristiwa(env.repo, "tantangan_selesai")).toHaveLength(1);
    // tick berikutnya tidak menyiarkan lagi
    env.app.mqtt.agregator.tick();
    await tunggu(100);
    expect(siaranTipe(a, "tantangan_selesai")).toHaveLength(1);
  });

  // Temuan 1 review R-A/R-B (keputusan lead 07-12-2026): siaran QoS 1 dan statistik QoS 0 terbit
  // pada tick yang sama. Tanpa antrean terbit, statistik (nomor urut lebih besar) sampai lebih dulu
  // dan dedupe Aedes membuang siarannya untuk klien yang berlangganan keduanya.
  it.each([
    ["waktu habis (lompat_n)", MULAI],
    ["semua_diam tidak tercapai", { action: "mulai", kind: "semua_diam", target: 5, duration_s: 10 }],
  ])("%s: HP yang juga berlangganan statistik dan monitor '#' tetap menerima siaran tantangan_selesai", async (_n, mulai) => {
    const env = await siapkan();
    const post = await dosenBody(env);
    const a = await hpSiap(env, A);
    expect(await langganan(a, topikSesi(SESI, "statistik"))).toBe(1);
    const t = await tokenMonitor(env);
    const mon = await sambung(env, { clientId: t.monitor_id, password: t.token });
    await langganan(mon, `kelas/${SESI}/#`);
    const id = (await post(urlTantangan, mulai)).json().id as string;
    await vi_waitFor(() => siaranTipe(a, "tantangan_mulai").length === 1 && siaranTipe(mon, "tantangan_mulai").length === 1);
    env.jam.t += 10_000;
    env.app.mqtt.agregator.tick();
    await vi_waitFor(() => jenisPesan(a, topikSesi(SESI, "statistik")).length > 0);
    await vi_waitFor(() => jenisPesan(mon, topikSesi(SESI, "metrik")).length > 0);
    await tunggu(100);
    expect(siaranTipe(a, "tantangan_selesai")).toMatchObject([{ challenge_id: id }]);
    expect(siaranTipe(mon, "tantangan_selesai")).toMatchObject([{ challenge_id: id }]);
  });

  it("dosen batalkan: HP menerima siaran tantangan_selesai dan status DB 'batal'", async () => {
    const env = await siapkan();
    const post = await dosenBody(env);
    const a = await hpSiap(env, A);
    const id = (await post(urlTantangan, MULAI)).json().id as string;
    env.jam.t += 2000; // lewati batas laju mulai/batal (R-2)
    expect((await post(urlTantangan, { action: "batal" })).statusCode).toBe(204);
    await vi_waitFor(() => siaranTipe(a, "tantangan_selesai").length === 1);
    expect(siaranTipe(a, "tantangan_selesai")[0]).toMatchObject({ challenge_id: id });
    expect(tantanganDb(env)).toMatchObject([{ id, status: "batal" }]);
  });

  it("telemetri setelah tantangan dibatalkan tidak menghasilkan perintah apa pun", async () => {
    const env = await siapkan();
    const post = await dosenBody(env);
    const a = await hpSiap(env, A);
    await post(urlTantangan, MULAI);
    env.jam.t += 2000; // lewati batas laju mulai/batal (R-2)
    expect((await post(urlTantangan, { action: "batal" })).statusCode).toBe(204);
    env.jam.t += 5000;
    kirimLompat(env, a, A, 0, 7);
    await tunggu(150);
    expect(perintahTipe(a, A, "tantangan_selesai")).toHaveLength(0);
  });

  it("keluarkan perangkat saat tantangan: progresnya hilang dan tidak masuk hasil", async () => {
    const env = await siapkan();
    const post = await dosenBody(env);
    const call = await dosen(env);
    const a = await hpSiap(env, A);
    const b = await hpSiap(env, B);
    const id = (await post(urlTantangan, MULAI)).json().id as string;
    env.jam.t += 4000;
    kirimLompat(env, a, A, 0, 7);
    kirimLompat(env, b, B, 0, 4);
    const papan = () => env.app.mqtt.tantangan.leaderboard(SESI, new Map([[A, "Hp0"], [B, "Hp1"]]), 5);
    await vi_waitFor(() => papan()?.length === 2);

    expect((await call("POST", `/api/dosen/perangkat/${A}/keluarkan`)).statusCode).toBe(204);
    await vi_waitFor(() => a.tertutup());
    expect(papan()).toEqual([{ nickname: "Hp1", value: 4, rank: 1 }]);

    await post(urlTantangan, { action: "batal" });
    await vi_waitFor(() => tantanganDb(env)[0]!.status === "batal");
    expect(env.repo.hasilTantangan(id).map((h) => h.perangkat_id)).toEqual([B]);
  });

  it("akhiri sesi saat tantangan berjalan: status DB 'batal' dan mesin bersih", async () => {
    const env = await siapkan();
    const post = await dosenBody(env);
    const a = await hpSiap(env, A);
    const id = (await post(urlTantangan, MULAI)).json().id as string;
    expect((await post(`/api/dosen/sesi/${SESI}/akhiri`)).statusCode).toBe(200);
    await vi_waitFor(() => a.tertutup());
    expect(tantanganDb(env)).toMatchObject([{ id, status: "batal" }]);
    expect(peristiwa(env.repo, "tantangan_selesai")).toHaveLength(1);
    expect(env.app.mqtt.tantangan.aktif(SESI)).toBeNull();
  });

  it("hapus sesi saat tantangan berjalan: tidak error, baris ikut terhapus, mesin bersih", async () => {
    const env = await siapkan();
    const post = await dosenBody(env);
    const call = await dosen(env);
    const a = await hpSiap(env, A);
    await post(urlTantangan, MULAI);
    const res = await call("DELETE", `/api/dosen/sesi/${SESI}`);
    expect(res.statusCode).toBe(204);
    await vi_waitFor(() => a.tertutup());
    expect(tantanganDb(env)).toEqual([]);
    expect(env.app.mqtt.tantangan.aktif(SESI)).toBeNull();
  });

  it("server menyala ulang (onReady): tantangan sisa proses lama 'berjalan' menjadi 'batal'", async () => {
    // Restart penuh disimulasikan: baris 'berjalan' disiapkan lewat repositori sebelum listen,
    // sehingga hook onReady yang sungguhan yang membatalkannya.
    const env = await siapkan({
      sebelumListen: (repo) =>
        repo.buatTantangan({
          id: "sisalama1",
          sesi_id: SESI,
          jenis: "lompat_n",
          target: 10,
          mulai_pada: AWAL - 1000,
          berakhir_pada: AWAL + 60_000,
        }),
    });
    expect(env.repo.ambilTantangan("sisalama1")).toMatchObject({ status: "batal", berakhir_pada: AWAL });
    // sesi tetap bisa memulai tantangan baru: mesin di memori memang kosong
    const post = await dosenBody(env);
    expect((await post(urlTantangan, MULAI)).statusCode).toBe(201);
  });
});

describe("broker: perbaikan review 3.8b (R-1, R-3, R-4)", () => {
  const MULAI = { action: "mulai", kind: "lompat_n", target: 10, duration_s: 60 };
  async function dosenPost(env: Lingkungan) {
    const res = await env.app.inject({
      method: "POST",
      url: "/api/dosen/login",
      headers: { origin: ORIGIN },
      payload: { password: SANDI },
    });
    const cookie = `dosen=${res.cookies.find((x) => x.name === "dosen")!.value}`;
    return (url: string, payload?: unknown) =>
      env.app.inject({ method: "POST", url, headers: { cookie, origin: ORIGIN }, payload: payload as object | undefined });
  }
  const urlT = `/api/dosen/sesi/${SESI}/tantangan`;
  const hasilPerintah = (k: Klien, id: string) =>
    k.pesan.filter((p) => p.topic === topikPerangkat(SESI, id, "perintah")).map((p) => JSON.parse(p.isi) as { type: string });
  const kirim = (env: Lingkungan, k: Klien, id: string, seq: number, jumps: number, window_ms = 2000) =>
    k.c.publish(topikTelemetri(id), telemetriSah(seq, { ts: env.jam.t, activity: "lompat", jumps, window_ms }), { qos: 0 });
  const kirimTunggu = async (env: Lingkungan, k: Klien, id: string, seq: number, jumps: number) => {
    kirim(env, k, id, seq, jumps);
    await vi_waitFor(() => env.app.mqtt.ingest.ambilKeadaan(id)?.seqMaks === seq);
  };
  const barisDb = (env: Lingkungan, id: string) =>
    env.db.prepare("SELECT status FROM tantangan WHERE id = ?").get(id) as { status: string } | undefined;
  const hpSelesai = async (env: Lingkungan, k: Klien, id: string) => {
    env.jam.t += 4000;
    await kirimTunggu(env, k, id, 0, 7);
    env.jam.t += 2000;
    kirim(env, k, id, 1, 7);
  };
  const dariPublish = (env: Lingkungan) => {
    const asli = env.app.mqtt.terbitkan.bind(env.app.mqtt);
    return vi.spyOn(env.app.mqtt, "terbitkan").mockImplementation((topik, ...sisa) => {
      if (topik.endsWith("/siaran") || topik.endsWith("/perintah")) throw new Error("publish gagal (tiruan)");
      asli(topik, ...(sisa as [unknown, 0 | 1, boolean?, (() => void)?]));
    });
  };

  it("R-1: HP selesai (peringkat 1) lalu dikeluarkan, saat tantangan dibatalkan baris hasilnya hilang dari DB", async () => {
    const env = await siapkan();
    const post = await dosenPost(env);
    const a = await sambungSah(env, A);
    expect(await langganan(a, topikPerintah(A))).toBe(1);
    const id = (await post(urlT, MULAI)).json().id as string;
    await hpSelesai(env, a, A);
    await vi_waitFor(() => env.repo.hasilTantangan(id).length === 1);
    expect(env.repo.hasilTantangan(id)[0]).toMatchObject({ perangkat_id: A, peringkat: 1 });

    env.repo.cabutPerangkat(A, env.jam.t);
    env.jam.t += 2000;
    expect((await post(urlT, { action: "batal" })).statusCode).toBe(204);
    await vi_waitFor(() => barisDb(env, id)?.status === "batal");
    expect(env.repo.hasilTantangan(id)).toEqual([]);
  });

  it("R-3: galat kait telemetri tantangan dicatat sekali per menit, ingest tetap menerima pesan dan broker hidup", async () => {
    const log: string[] = [];
    const env = await siapkan({ tampungLog: log });
    const post = await dosenPost(env);
    const a = await sambungSah(env, A);
    await post(urlT, MULAI);
    vi.spyOn(env.repo, "ambilPerangkat").mockImplementation(() => {
      throw new Error("db rusak (tiruan)");
    });
    env.jam.t += 100;
    for (let seq = 0; seq < 3; seq++) await kirimTunggu(env, a, A, seq, 1);
    const baris = () => log.join("").split("\n").filter((l) => l.includes("kait telemetri (tantangan) gagal"));
    expect(baris()).toHaveLength(1);
    expect(env.app.mqtt.ingest.ambilKeadaan(A)?.seqMaks).toBe(2);
    expect(a.tertutup()).toBe(false);

    // lewat satu menit: dicatat lagi, membawa hitungan yang diredam
    env.jam.t += 61_000;
    await kirimTunggu(env, a, A, 3, 1);
    expect(baris()).toHaveLength(2);
    expect(JSON.parse(baris()[1]!)).toMatchObject({ berulang: 2 });

    // hitungan yang masih tertunda dicatat oleh pembersih berkala setelah selangnya lewat
    await kirimTunggu(env, a, A, 4, 1);
    await kirimTunggu(env, a, A, 5, 1);
    expect(baris()).toHaveLength(2);
    env.jam.t += 61_000;
    env.app.mqtt.bersihkanBerkala();
    expect(baris()).toHaveLength(3);
    expect(JSON.parse(baris()[2]!)).toMatchObject({ berulang: 2 });
    // entrinya sudah dihapus: pembersihan berikutnya tidak mencatat apa-apa lagi
    env.jam.t += 61_000;
    env.app.mqtt.bersihkanBerkala();
    expect(baris()).toHaveLength(3);
  });

  it("R-4: publish siaran tantangan_mulai gagal, rute tetap 201 dan baris DB berjalan ada", async () => {
    const log: string[] = [];
    const env = await siapkan({ tampungLog: log });
    const post = await dosenPost(env);
    dariPublish(env);
    const res = await post(urlT, MULAI);
    expect(res.statusCode).toBe(201);
    expect(barisDb(env, res.json().id)?.status).toBe("berjalan");
    expect(log.join("")).toContain("siaran tantangan_mulai gagal");
  });

  it("R-4: publish perintah gagal saat HP selesai, hasil tantangan tetap ditulis ke DB", async () => {
    const log: string[] = [];
    const env = await siapkan({ tampungLog: log });
    const post = await dosenPost(env);
    const a = await sambungSah(env, A);
    const id = (await post(urlT, MULAI)).json().id as string;
    dariPublish(env);
    await hpSelesai(env, a, A);
    await vi_waitFor(() => env.repo.hasilTantangan(id).length === 1);
    expect(env.repo.hasilTantangan(id)[0]).toMatchObject({ perangkat_id: A, peringkat: 1 });
    expect(hasilPerintah(a, A)).toEqual([]);
    expect(log.join("")).toContain("perintah tantangan_selesai gagal");
  });

  it("R-4: publish siaran gagal saat batal, status DB tetap 'batal' dan rute 204", async () => {
    const log: string[] = [];
    const env = await siapkan({ tampungLog: log });
    const post = await dosenPost(env);
    const id = (await post(urlT, MULAI)).json().id as string;
    dariPublish(env);
    env.jam.t += 2000;
    expect((await post(urlT, { action: "batal" })).statusCode).toBe(204);
    expect(barisDb(env, id)?.status).toBe("batal");
    expect(log.join("")).toContain("siaran tantangan_selesai gagal");
  });
});

describe("broker: perintah dosen ujung-ke-ujung (3.8c)", () => {
  const C = "perang03";
  const D = "perang04";
  const GETAR = { to: "semua", type: "getar", pattern: [100, 50, 100] };
  const urlPerintah = `/api/dosen/sesi/${SESI}/perintah`;

  /** Dua HP tambahan: C (nanti dikeluarkan) dan D (terdaftar tetapi tidak pernah tersambung). */
  const tambahCD = (repo: Repositori) => {
    for (const [i, id] of [C, D].entries()) {
      const token = buatToken();
      tokenPerangkat[id] = token;
      repo.tambahPerangkat({
        id,
        sesi_id: SESI,
        nama_panggilan: `Hp${i + 2}`,
        jenis: "hp",
        platform: "android",
        token_hash: hashToken(token),
        bergabung_pada: AWAL,
      });
    }
  };

  async function masukDosen(env: Lingkungan) {
    const res = await env.app.inject({
      method: "POST",
      url: "/api/dosen/login",
      remoteAddress: "127.0.0.1",
      headers: { origin: ORIGIN },
      payload: { password: SANDI },
    });
    const cookie = `dosen=${res.cookies.find((x) => x.name === "dosen")!.value}`;
    return (url: string, payload?: unknown) =>
      env.app.inject({ method: "POST", url, headers: { cookie, origin: ORIGIN }, payload: payload as object | undefined });
  }

  /** HP tersambung dan berlangganan siaran sesi + perintah miliknya. */
  async function hpSiap(env: Lingkungan, id: string) {
    const k = await sambungSah(env, id);
    expect(await langganan(k, topikSesi(SESI, "siaran"))).toBe(1);
    expect(await langganan(k, topikPerintah(id))).toBe(1);
    return k;
  }
  const isiTopik = (k: Klien, topik: string) =>
    k.pesan.filter((p) => p.topic === topik).map((p) => JSON.parse(p.isi) as Record<string, unknown>);
  const perintahDi = (k: Klien, id: string, type: string) => isiTopik(k, topikPerintah(id)).filter((p) => p.type === type);
  const siaranDi = (k: Klien, type: string) => isiTopik(k, topikSesi(SESI, "siaran")).filter((p) => p.type === type);

  it("getar ke semua: tiap HP aktif menerima perintahnya sendiri (sah, id unik), HP dikeluarkan tidak, sent = HP aktif termasuk yang offline", async () => {
    const env = await siapkan({ sebelumListen: tambahCD });
    const post = await masukDosen(env);
    const a = await hpSiap(env, A);
    const b = await hpSiap(env, B);
    const c = await hpSiap(env, C);
    expect((await post(`/api/dosen/perangkat/${C}/keluarkan`)).statusCode).toBe(204);
    await vi_waitFor(() => perintahDi(c, C, "dikeluarkan").length === 1);

    const res = await post(urlPerintah, GETAR);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ sent: 3 }); // A, B, dan D yang offline; C sudah dicabut

    await vi_waitFor(() => perintahDi(a, A, "getar").length === 1 && perintahDi(b, B, "getar").length === 1);
    const pa = perintahDi(a, A, "getar")[0]!;
    const pb = perintahDi(b, B, "getar")[0]!;
    for (const p of [pa, pb]) {
      expect(skemaPerintah.safeParse(p).success).toBe(true);
      expect(p).toMatchObject({ v: 1, type: "getar", pattern: [100, 50, 100], ts: AWAL });
      expect(p).not.toHaveProperty("to");
    }
    expect(pa.id).not.toBe(pb.id);
    await tunggu(150);
    expect(perintahDi(c, C, "getar")).toHaveLength(0);
    expect(perintahDi(a, A, "getar")).toHaveLength(1); // tidak ganda
    expect(perintahDi(b, B, "getar")).toHaveLength(1);
  });

  it("warna ke semua: tiap HP menerima perintah warna sah dengan id berbeda", async () => {
    const env = await siapkan();
    const post = await masukDosen(env);
    const a = await hpSiap(env, A);
    const b = await hpSiap(env, B);
    const res = await post(urlPerintah, { to: "semua", type: "warna", color: "#00ff00", duration_ms: 800 });
    expect(res.json()).toEqual({ sent: 2 });
    await vi_waitFor(() => perintahDi(a, A, "warna").length === 1 && perintahDi(b, B, "warna").length === 1);
    const pa = perintahDi(a, A, "warna")[0]!;
    const pb = perintahDi(b, B, "warna")[0]!;
    expect(skemaPerintah.safeParse(pa).success && skemaPerintah.safeParse(pb).success).toBe(true);
    expect(pa).toMatchObject({ color: "#00ff00", duration_ms: 800 });
    expect(pa.id).not.toBe(pb.id);
  });

  it("pesan ke semua: semua HP dan monitor menerima 1 siaran pengumuman, tidak ada perintah 'pesan' per HP", async () => {
    const env = await siapkan();
    const post = await masukDosen(env);
    const a = await hpSiap(env, A);
    const b = await hpSiap(env, B);
    const t = await tokenMonitor(env);
    const mon = await sambungSah(env, t.monitor_id, { password: t.token });
    await langganan(mon, `kelas/${SESI}/#`, 0);

    const res = await post(urlPerintah, { to: "semua", type: "pesan", text: "Kumpul di depan" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ sent: 1 });

    await vi_waitFor(() => [a, b, mon].every((k) => siaranDi(k, "pengumuman").length === 1));
    for (const k of [a, b, mon]) {
      const s = siaranDi(k, "pengumuman")[0]!;
      expect(skemaSiaran.safeParse(s).success).toBe(true);
      expect(s).toMatchObject({ v: 1, type: "pengumuman", text: "Kumpul di depan", ts: AWAL });
    }
    await tunggu(150);
    for (const k of [a, b, mon]) {
      expect(siaranDi(k, "pengumuman")).toHaveLength(1);
      expect(k.pesan.filter((p) => p.topic.endsWith("/perintah"))).toHaveLength(0);
    }
  });

  it("pesan ke satu HP: hanya HP itu menerima perintah 'pesan', tanpa siaran", async () => {
    const env = await siapkan();
    const post = await masukDosen(env);
    const a = await hpSiap(env, A);
    const b = await hpSiap(env, B);
    const res = await post(urlPerintah, { to: A, type: "pesan", text: "Hai Rina" });
    expect(res.json()).toEqual({ sent: 1 });
    await vi_waitFor(() => perintahDi(a, A, "pesan").length === 1);
    expect(skemaPerintah.safeParse(perintahDi(a, A, "pesan")[0]).success).toBe(true);
    expect(perintahDi(a, A, "pesan")[0]).toMatchObject({ text: "Hai Rina" });
    await tunggu(150);
    expect(b.pesan).toHaveLength(0);
    expect(siaranDi(a, "pengumuman")).toHaveLength(0);
  });

  it("warna ke satu HP: hanya HP itu yang menerima", async () => {
    const env = await siapkan();
    const post = await masukDosen(env);
    const a = await hpSiap(env, A);
    const b = await hpSiap(env, B);
    const res = await post(urlPerintah, { to: B, type: "warna", color: "#123456", duration_ms: 1000 });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ sent: 1 });
    await vi_waitFor(() => perintahDi(b, B, "warna").length === 1);
    expect(skemaPerintah.safeParse(perintahDi(b, B, "warna")[0]).success).toBe(true);
    await tunggu(150);
    expect(a.pesan).toHaveLength(0);
    expect(b.pesan).toHaveLength(1);
  });

  describe("R-A 3.8c: monitor tidak menerima perintah HP", () => {
    /** Monitor berlangganan kelas/{sesi}/# (termasuk perintah semua HP). */
    async function monitorSiap(env: Lingkungan) {
      const t = await tokenMonitor(env);
      const mon = await sambungSah(env, t.monitor_id, { password: t.token });
      expect(await langganan(mon, `kelas/${SESI}/#`, 0)).toBe(0);
      return mon;
    }
    const PENANDA = { v: 1, ts: AWAL, type: "uji" };
    const tandaiSampai = async (env: Lingkungan, mon: Klien) => {
      // Penanda diterbitkan SETELAH perintah; Aedes berurutan, jadi saat penanda sampai di monitor,
      // perintah yang (salah) diteruskan pasti sudah sampai juga.
      env.app.mqtt.terbitkan(topikSesi(SESI, "siaran"), PENANDA, 0);
      await vi_waitFor(() => mon.pesan.some((p) => p.topic === topikSesi(SESI, "siaran") && p.isi.includes('"uji"')));
    };
    const perintahDiMonitor = (mon: Klien) => mon.pesan.filter((p) => p.topic.endsWith("/perintah"));

    it("getar ke semua: tiap HP menerima perintahnya, monitor menerima 0 perintah", async () => {
      const env = await siapkan();
      const post = await masukDosen(env);
      const a = await hpSiap(env, A);
      const b = await hpSiap(env, B);
      const mon = await monitorSiap(env);
      expect((await post(urlPerintah, GETAR)).json()).toEqual({ sent: 2 });
      await tandaiSampai(env, mon);
      await vi_waitFor(() => perintahDi(a, A, "getar").length === 1 && perintahDi(b, B, "getar").length === 1);
      expect(perintahDiMonitor(mon)).toHaveLength(0);
    });

    it("siaran pengumuman tetap sampai ke monitor dan HP", async () => {
      const env = await siapkan();
      const post = await masukDosen(env);
      const a = await hpSiap(env, A);
      const mon = await monitorSiap(env);
      expect((await post(urlPerintah, { to: "semua", type: "pesan", text: "Istirahat" })).json()).toEqual({ sent: 1 });
      await vi_waitFor(() => siaranDi(mon, "pengumuman").length === 1 && siaranDi(a, "pengumuman").length === 1);
      expect(perintahDiMonitor(mon)).toHaveLength(0);
    });

    // Review R-A/R-B: bagian "tidak ke monitor" dari tes ini TIDAK membuktikan R-A. Perintah ini
    // diterbitkan di dalam authorizePublish telemetri, jadi nomor urutnya lebih kecil dari telemetri
    // yang sampai lebih dulu, dan fitur dedupe Aedes membuangnya untuk monitor sebelum
    // authorizeForward dipanggil (uji mutasi: tetap hijau tanpa R-A). Bukti R-A ada di tes
    // "keputusan authorizeForward" di bawah.
    it("perintah tantangan_selesai dari server sampai ke HP (rank 1)", async () => {
      const env = await siapkan();
      const post = await masukDosen(env);
      const a = await hpSiap(env, A);
      const mon = await monitorSiap(env);
      const id = (await post(`/api/dosen/sesi/${SESI}/tantangan`, { action: "mulai", kind: "lompat_n", target: 10, duration_s: 10 }))
        .json().id as string;
      const lompat = async (seq: number) => {
        a.c.publish(
          topikTelemetri(A),
          telemetriSah(seq, { ts: env.jam.t, activity: "lompat", jumps: 7, window_ms: 2000 }),
          { qos: 0 },
        );
        await vi_waitFor(() => env.app.mqtt.ingest.ambilKeadaan(A)?.seqMaks === seq);
      };
      env.jam.t += 4000;
      await lompat(0);
      env.jam.t += 2000;
      await lompat(1);
      await vi_waitFor(() => perintahDi(a, A, "tantangan_selesai").length === 1);
      expect(perintahDi(a, A, "tantangan_selesai")[0]).toMatchObject({ challenge_id: id, rank: 1 });
      await tandaiSampai(env, mon);
    });

    it("keputusan authorizeForward: perintah HP ditahan untuk monitor dan klien tanpa konteks, diteruskan ke HP; siaran diteruskan ke monitor", async () => {
      const env = await siapkan();
      await hpSiap(env, A);
      const t = await tokenMonitor(env);
      await sambungSah(env, t.monitor_id, { password: t.token });
      const aedes = env.app.mqtt.aedes;
      // `clients` ada di objek Aedes tetapi tidak dicantumkan di tipenya.
      const klien = (aedes as unknown as { clients: unknown }).clients as Record<string, Parameters<NonNullable<typeof aedes.authorizeForward>>[0]>;
      const monC = klien[t.monitor_id];
      const hpC = klien[A];
      expect(monC).toBeDefined();
      expect(hpC).toBeDefined();
      const paket = (topic: string) =>
        ({ cmd: "publish", topic, payload: Buffer.from("{}"), qos: 1, retain: false, dup: false }) as Parameters<
          NonNullable<typeof aedes.authorizeForward>
        >[1];
      const teruskan = aedes.authorizeForward!.bind(aedes);
      expect(teruskan(monC!, paket(topikPerintah(A)))).toBeNull();
      expect(teruskan(undefined as unknown as typeof monC & object, paket(topikPerintah(A)))).toBeNull();
      expect(teruskan(hpC!, paket(topikPerintah(A)))).not.toBeNull();
      expect(teruskan(monC!, paket(topikSesi(SESI, "siaran")))).not.toBeNull();
    });

    it("temuan 2 R-A: perintah hanya diteruskan ke HP pemilik topik (ID perangkat DAN sesi cocok)", async () => {
      const env = await siapkan();
      await hpSiap(env, A);
      await hpSiap(env, B);
      const aedes = env.app.mqtt.aedes;
      const klien = (aedes as unknown as { clients: unknown }).clients as Record<string, Parameters<NonNullable<typeof aedes.authorizeForward>>[0]>;
      const paket = (topic: string) =>
        ({ cmd: "publish", topic, payload: Buffer.from("{}"), qos: 1, retain: false, dup: false }) as Parameters<
          NonNullable<typeof aedes.authorizeForward>
        >[1];
      const teruskan = aedes.authorizeForward!.bind(aedes);
      expect(teruskan(klien[A]!, paket(topikPerintah(A)))).not.toBeNull();
      expect(teruskan(klien[B]!, paket(topikPerintah(A)))).toBeNull(); // HP lain, sesi sama
      expect(teruskan(klien[A]!, paket(topikPerangkat("sesi0002", A, "perintah")))).toBeNull(); // ID sama, sesi lain
    });

    it("perintah dikeluarkan sampai ke HP yang dikeluarkan, tidak ke monitor", async () => {
      const env = await siapkan();
      const post = await masukDosen(env);
      const a = await hpSiap(env, A);
      const mon = await monitorSiap(env);
      expect((await post(`/api/dosen/perangkat/${A}/keluarkan`)).statusCode).toBe(204);
      await vi_waitFor(() => perintahDi(a, A, "dikeluarkan").length === 1);
      await tandaiSampai(env, mon);
      expect(perintahDiMonitor(mon)).toHaveLength(0);
    });
  });

  it("ACL: HP tidak bisa berlangganan perintah HP lain, jadi tidak menerimanya", async () => {
    const env = await siapkan();
    const post = await masukDosen(env);
    const a = await hpSiap(env, A);
    const b = await hpSiap(env, B);
    expect(await langganan(a, topikPerintah(B))).toBe(128);
    expect(await langganan(a, `kelas/${SESI}/perangkat/+/perintah`)).toBe(128);
    expect((await post(urlPerintah, { to: B, type: "getar", pattern: [50] })).statusCode).toBe(200);
    env.jam.t += 1000;
    expect((await post(urlPerintah, GETAR)).json()).toEqual({ sent: 2 });
    await vi_waitFor(() => perintahDi(b, B, "getar").length === 2);
    await vi_waitFor(() => perintahDi(a, A, "getar").length === 1);
    await tunggu(150);
    expect(a.pesan.filter((p) => p.topic === topikPerintah(B))).toHaveLength(0);
    expect(a.pesan.filter((p) => p.topic !== topikPerintah(A))).toHaveLength(0);
  });

  it("peristiwa 'perintah' tercatat tanpa isi pesan", async () => {
    const env = await siapkan();
    const post = await masukDosen(env);
    await post(urlPerintah, { to: A, type: "pesan", text: "teks-rahasia-uji" });
    const ev = peristiwa(env.repo, "perintah");
    expect(ev).toHaveLength(1);
    expect(ev[0]!.perangkat_id).toBe(A);
    expect(JSON.parse(ev[0]!.detail!)).toEqual({ type: "pesan", to: "satu", jumlah: 1 });
    expect(JSON.stringify(ev)).not.toContain("teks-rahasia-uji");
  });

  describe("P4: galat publish yang dilaporkan lewat callback Aedes", () => {
    /** Tiruan: Aedes tidak melempar, tetapi memanggil callback dengan Error. */
    const publishGagalLewatCallback = (env: Lingkungan) =>
      vi.spyOn(env.app.mqtt.aedes, "publish").mockImplementation(((_paket: unknown, selesai: (g?: Error | null) => void) => {
        selesai(new Error("publish gagal (tiruan callback)"));
      }) as never);

    it("perintah ke satu HP: log 'perintah dosen gagal' tercatat dan rute tetap 200", async () => {
      const log: string[] = [];
      const env = await siapkan({ tampungLog: log });
      const post = await masukDosen(env);
      const spy = publishGagalLewatCallback(env);
      const res = await post(urlPerintah, { to: A, type: "getar", pattern: [100] });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ sent: 1 });
      expect(spy).toHaveBeenCalledTimes(1);
      const baris = log.join("").split("\n").filter((l) => l.includes("perintah dosen gagal"));
      expect(baris).toHaveLength(1);
      expect(baris[0]).toContain("publish gagal (tiruan callback)");
      expect(peristiwa(env.repo, "perintah")).toHaveLength(1);
    });

    it("getar ke semua: satu baris log per HP yang gagal, rute tetap 200 {sent:2}", async () => {
      const log: string[] = [];
      const env = await siapkan({ tampungLog: log });
      const post = await masukDosen(env);
      publishGagalLewatCallback(env);
      const res = await post(urlPerintah, GETAR);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ sent: 2 });
      expect(log.join("").split("\n").filter((l) => l.includes("perintah dosen gagal"))).toHaveLength(2);
    });

    it("pesan ke semua: log 'siaran pengumuman gagal' tercatat dan rute tetap 200 {sent:1}", async () => {
      const log: string[] = [];
      const env = await siapkan({ tampungLog: log });
      const post = await masukDosen(env);
      publishGagalLewatCallback(env);
      const res = await post(urlPerintah, { to: "semua", type: "pesan", text: "teks-unik-semua-uji" });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ sent: 1 });
      expect(log.join("")).toContain("siaran pengumuman gagal");
      expect(log.join("")).not.toContain("teks-unik-semua-uji"); // B2 (review 3.8c R-D)
    });

    it("pesan ke satu HP gagal: teks pesan tidak masuk log (B2, review 3.8c R-D)", async () => {
      const log: string[] = [];
      const env = await siapkan({ tampungLog: log });
      const post = await masukDosen(env);
      publishGagalLewatCallback(env);
      const res = await post(urlPerintah, { to: A, type: "pesan", text: "teks-unik-satu-uji" });
      expect(res.statusCode).toBe(200);
      expect(log.join("")).toContain("perintah dosen gagal");
      expect(log.join("")).not.toContain("teks-unik-satu-uji");
    });

    it("publish berhasil: tidak ada baris log galat", async () => {
      const log: string[] = [];
      const env = await siapkan({ tampungLog: log });
      const post = await masukDosen(env);
      await hpSiap(env, A);
      expect((await post(urlPerintah, { to: A, type: "getar", pattern: [100] })).statusCode).toBe(200);
      await tunggu(100);
      expect(log.join("")).not.toContain("perintah dosen gagal");
    });
  });

  describe("P4(b): HP dikeluarkan lewat rute lalu tantangan habis waktu (tindak lanjut R-1)", () => {
    const MULAI = { action: "mulai", kind: "lompat_n", target: 10, duration_s: 60 };
    const urlT = `/api/dosen/sesi/${SESI}/tantangan`;
    const kirim = (env: Lingkungan, k: Klien, id: string, seq: number) =>
      k.c.publish(topikTelemetri(id), telemetriSah(seq, { ts: env.jam.t, activity: "lompat", jumps: 7, window_ms: 2000 }), { qos: 0 });
    const kirimTunggu = async (env: Lingkungan, k: Klien, id: string, seq: number) => {
      kirim(env, k, id, seq);
      await vi_waitFor(() => env.app.mqtt.ingest.ambilKeadaan(id)?.seqMaks === seq);
    };
    const barisHasil = (env: Lingkungan, tid: string) =>
      env.db.prepare("SELECT perangkat_id FROM hasil_tantangan WHERE tantangan_id = ? ORDER BY perangkat_id").all(tid) as Array<{ perangkat_id: string }>;
    const statusDb = (env: Lingkungan, tid: string) =>
      (env.db.prepare("SELECT status FROM tantangan WHERE id = ?").get(tid) as { status: string } | undefined)?.status;

    it("hasil HP yang dikeluarkan lewat rute hilang saat waktu habis; hasil HP lain tetap", async () => {
      const env = await siapkan();
      const post = await masukDosen(env);
      const a = await hpSiap(env, A);
      const b = await hpSiap(env, B);
      const id = (await post(urlT, MULAI)).json().id as string;

      env.jam.t += 4000;
      await kirimTunggu(env, a, A, 0);
      await kirimTunggu(env, b, B, 0);
      env.jam.t += 2000;
      kirim(env, a, A, 1);
      await vi_waitFor(() => perintahDi(a, A, "tantangan_selesai").length === 1);
      kirim(env, b, B, 1);
      await vi_waitFor(() => perintahDi(b, B, "tantangan_selesai").length === 1);
      expect(perintahDi(a, A, "tantangan_selesai")[0]).toMatchObject({ rank: 1 });
      await vi_waitFor(() => barisHasil(env, id).length === 2 || statusDb(env, id) !== "berjalan");

      // dikeluarkan lewat rute (bukan repo langsung)
      expect((await post(`/api/dosen/perangkat/${A}/keluarkan`)).statusCode).toBe(204);
      expect(env.repo.ambilPerangkat(A)!.dicabut_pada).not.toBeNull();

      // waktu habis, bukan batal
      env.jam.t = AWAL + 61_000;
      env.app.mqtt.agregator.tick();
      await vi_waitFor(() => statusDb(env, id) !== "berjalan");
      expect(statusDb(env, id)).toBe("selesai");
      expect(barisHasil(env, id).map((r) => r.perangkat_id)).toEqual([B]);
      expect(env.repo.hasilTantangan(id).find((h) => h.perangkat_id === A)).toBeUndefined();
      expect(env.repo.hasilTantangan(id).find((h) => h.perangkat_id === B)).toMatchObject({ progres: 10 });
    });
  });
});

describe("broker: antrean terbit server (temuan 1 review R-A/R-B)", () => {
  type CbPublish = (galat?: Error | null) => void;
  type PanggilanPublish = { topik: string; cb: CbPublish };

  /** Mengganti aedes.publish dengan tiruan yang mencatat panggilan; `perilaku` menentukan nasib callback. */
  const tiruPublish = (env: Lingkungan, perilaku: (p: PanggilanPublish, urutan: number) => void) => {
    const panggilan: PanggilanPublish[] = [];
    vi.spyOn(env.app.mqtt.aedes, "publish").mockImplementation(((paket: { topic: string }, cb: CbPublish) => {
      const p = { topik: paket.topic, cb };
      panggilan.push(p);
      perilaku(p, panggilan.length - 1);
    }) as never);
    return panggilan;
  };
  const topikUji = (n: number) => `kelas/${SESI}/uji${n}`;

  it("beberapa terbitkan dalam satu tick sampai ke aedes.publish dalam urutan yang sama", async () => {
    const env = await siapkan();
    const panggilan = tiruPublish(env, (p) => p.cb());
    for (let i = 0; i < 6; i++) env.app.mqtt.terbitkan(topikUji(i), { i }, i % 2 === 0 ? 1 : 0);
    await tunggu(50);
    expect(panggilan.map((p) => p.topik)).toEqual([0, 1, 2, 3, 4, 5].map(topikUji));
  });

  it("publish kedua menunggu publish pertama selesai, tidak dipanggil bersamaan", async () => {
    const env = await siapkan();
    const panggilan = tiruPublish(env, () => {}); // callback tidak dipanggil
    env.app.mqtt.terbitkan(topikUji(0), {}, 1);
    env.app.mqtt.terbitkan(topikUji(1), {}, 1);
    expect(panggilan).toHaveLength(1);
    panggilan[0]!.cb();
    expect(panggilan).toHaveLength(2);
  });

  it("pengaman: callback aedes.publish tidak pernah dipanggil, publish berikutnya tetap jalan (dilepas setImmediate)", async () => {
    const env = await siapkan();
    const panggilan = tiruPublish(env, () => {}); // tidak pernah memanggil callback
    for (let i = 0; i < 4; i++) env.app.mqtt.terbitkan(topikUji(i), {}, 1);
    await tunggu(50);
    expect(panggilan.map((p) => p.topik)).toEqual([0, 1, 2, 3].map(topikUji));
  });

  it("aedes.publish melempar sinkron: tidak ada galat ke pemanggil, galat dicatat di log, publish berikutnya tetap jalan", async () => {
    const log: string[] = [];
    const env = await siapkan({ tampungLog: log });
    const dipanggil: string[] = [];
    vi.spyOn(env.app.mqtt.aedes, "publish").mockImplementation(((paket: { topic: string }, cb: CbPublish) => {
      dipanggil.push(paket.topic);
      if (paket.topic === topikUji(0)) throw new Error("aedes rusak (tiruan)");
      cb();
    }) as never);
    expect(() => {
      env.app.mqtt.terbitkan(topikUji(0), {}, 1);
      env.app.mqtt.terbitkan(topikUji(1), {}, 1);
    }).not.toThrow();
    await tunggu(50);
    expect(dipanggil).toEqual([topikUji(0), topikUji(1)]);
    const teks = log.join("");
    expect(teks).toContain("publish server gagal");
    expect(teks).toContain("aedes rusak (tiruan)");
  });

  it("terbitkanAman dengan aedes.publish yang melempar sinkron: tercatat dengan pesan log-nya dan antrean tidak macet", async () => {
    const log: string[] = [];
    const env = await siapkan({ tampungLog: log });
    const dipanggil: string[] = [];
    vi.spyOn(env.app.mqtt.aedes, "publish").mockImplementation(((paket: { topic: string }, cb: CbPublish) => {
      dipanggil.push(paket.topic);
      if (dipanggil.length === 1) throw new Error("aedes rusak (tiruan)");
      cb();
    }) as never);
    expect(() => env.app.mqtt.kirimPerintah(SESI, { to: "semua", type: "pesan", text: "halo" } as never)).not.toThrow();
    env.app.mqtt.terbitkan(topikUji(1), {}, 1);
    await tunggu(50);
    expect(dipanggil).toEqual([`kelas/${SESI}/siaran`, topikUji(1)]);
    expect(log.join("")).toContain("siaran pengumuman gagal");
  });

  it("aedes.publish memanggil callback dengan galat: diteruskan ke callback selesai dan publish berikutnya tetap jalan", async () => {
    const env = await siapkan();
    const panggilan = tiruPublish(env, (p, n) => p.cb(n === 0 ? new Error("gagal (tiruan)") : null));
    const selesai1 = vi.fn();
    const selesai2 = vi.fn();
    env.app.mqtt.terbitkan(topikUji(0), {}, 1, false, selesai1);
    env.app.mqtt.terbitkan(topikUji(1), {}, 1, false, selesai2);
    await tunggu(50);
    expect(panggilan).toHaveLength(2);
    expect(selesai1).toHaveBeenCalledTimes(1);
    expect(selesai1.mock.calls[0]![0]).toBeInstanceOf(Error);
    expect(selesai2).toHaveBeenCalledTimes(1);
    expect(selesai2.mock.calls[0]![0]).toBeUndefined();
  });

  it("galat bentuk isi (JSON tak bisa dibuat) tetap dilempar ke pemanggil dan tidak masuk antrean", async () => {
    const env = await siapkan();
    const panggilan = tiruPublish(env, (p) => p.cb());
    const melingkar: Record<string, unknown> = {};
    melingkar.diri = melingkar;
    expect(() => env.app.mqtt.terbitkan(topikUji(0), melingkar, 1)).toThrow();
    env.app.mqtt.terbitkan(topikUji(1), {}, 1);
    await tunggu(50);
    expect(panggilan.map((p) => p.topik)).toEqual([topikUji(1)]);
  });

  it("callback dipanggil dua kali: selesai hanya sekali dan antrean tidak dilepas dua kali", async () => {
    const env = await siapkan();
    const panggilan = tiruPublish(env, () => {});
    const selesai = [vi.fn(), vi.fn(), vi.fn()];
    for (let i = 0; i < 3; i++) env.app.mqtt.terbitkan(topikUji(i), {}, 1, false, selesai[i]!);
    expect(panggilan).toHaveLength(1);

    // item 0: callback dipanggil, lalu dipanggil lagi segera
    panggilan[0]!.cb();
    panggilan[0]!.cb();
    expect(panggilan).toHaveLength(2); // item 1 jalan, item 2 masih menunggu
    expect(selesai[0]).toHaveBeenCalledTimes(1);

    // setImmediate item 0 sudah tidak berpengaruh; item 1 tetap ditahan sampai dilepas sendiri
    await tunggu(50);
    expect(panggilan.map((p) => p.topik)).toEqual([0, 1, 2].map(topikUji));
    expect(panggilan.filter((p) => p.topik === topikUji(1))).toHaveLength(1);
    expect(selesai[1]).toHaveBeenCalledTimes(0); // callback item 1 tak pernah dipanggil
  });

  it("callback terlambat milik item lama tidak melepas item yang sedang berjalan", async () => {
    const env = await siapkan();
    const panggilan = tiruPublish(env, () => {});
    for (let i = 0; i < 3; i++) env.app.mqtt.terbitkan(topikUji(i), {}, 1);
    await tunggu(0);
    await new Promise<void>((s) => setImmediate(s)); // item 0 dilepas setImmediate, item 1 mulai
    expect(panggilan.length).toBeGreaterThanOrEqual(2);
    const sebelum = panggilan.length;
    if (sebelum < 3) {
      // item 1 sedang berjalan; callback terlambat item 0 tidak boleh memajukan item 2
      panggilan[0]!.cb();
      expect(panggilan).toHaveLength(sebelum);
    }
    await tunggu(50);
    expect(panggilan).toHaveLength(3);
  });

  it("callback selesai milik pemanggil yang melempar: dicatat ke log, proses hidup, antrean berlanjut", async () => {
    const log: string[] = [];
    const env = await siapkan({ tampungLog: log });
    const panggilan = tiruPublish(env, (p) => setImmediate(() => p.cb()));
    env.app.mqtt.terbitkan(topikUji(0), {}, 1, false, () => {
      throw new Error("callback rusak (tiruan)");
    });
    env.app.mqtt.terbitkan(topikUji(1), {}, 1);
    await tunggu(50);
    expect(panggilan.map((p) => p.topik)).toEqual([0, 1].map(topikUji));
    const baris = log.join("").split("\n").filter((l) => l.includes("callback publish server gagal"));
    expect(baris).toHaveLength(1);
    expect(baris[0]).toContain("callback rusak (tiruan)");
  });

  it("tutup() mengosongkan antrean: publish yang tertunda tidak dikirim lagi", async () => {
    const env = await siapkan();
    const panggilan = tiruPublish(env, () => {});
    for (let i = 0; i < 3; i++) env.app.mqtt.terbitkan(topikUji(i), {}, 1);
    expect(panggilan).toHaveLength(1);
    await env.app.close();
    app = null;
    await tunggu(30);
    expect(panggilan.length).toBeLessThanOrEqual(2);
  });
});

describe("broker: keluarkan massal ujung-ke-ujung (3.8d)", () => {
  const urlMassal = `/api/dosen/sesi/${SESI}/keluarkan-massal`;
  async function dosenPost(env: Lingkungan) {
    const res = await env.app.inject({
      method: "POST",
      url: "/api/dosen/login",
      remoteAddress: "127.0.0.1",
      headers: { origin: ORIGIN },
      payload: { password: SANDI },
    });
    const cookie = `dosen=${res.cookies.find((x) => x.name === "dosen")!.value}`;
    return (url: string, payload?: unknown) =>
      env.app.inject({ method: "POST", url, headers: { cookie, origin: ORIGIN }, payload: payload as object | undefined });
  }
  const hpSiap = async (env: Lingkungan, id: string) => {
    const k = await sambungSah(env, id);
    expect(await langganan(k, topikPerintah(id))).toBe(1);
    return k;
  };
  const tipePerintah = (k: Klien, id: string, type: string) =>
    k.pesan.filter((p) => p.topic === topikPerintah(id)).map((p) => JSON.parse(p.isi) as { type: string }).filter((p) => p.type === type);

  it("dua HP tersambung: keduanya menerima 'dikeluarkan', diputus, tidak bisa sambung lagi; 2 peristiwa dikeluarkan", async () => {
    const env = await siapkan();
    const post = await dosenPost(env);
    const a = await hpSiap(env, A);
    const b = await hpSiap(env, B);
    const res = await post(urlMassal, { device_ids: [A, B] });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ removed: 2, skipped: 0 });
    await vi_waitFor(() => tipePerintah(a, A, "dikeluarkan").length === 1 && tipePerintah(b, B, "dikeluarkan").length === 1);
    await vi_waitFor(() => a.tertutup() && b.tertutup());
    expect((await sambung(env, { clientId: A })).berhasil).toBe(false);
    expect((await sambung(env, { clientId: B })).berhasil).toBe(false);
    expect(peristiwa(env.repo, "dikeluarkan").map((e) => e.perangkat_id).sort()).toEqual([A, B]);
    const alasan = peristiwa(env.repo, "tolak_auth").map((e) => JSON.parse(e.detail!).alasan);
    expect(alasan).toEqual(["dicabut", "dicabut"]);
    await vi_waitFor(() => env.app.mqtt.jumlahKlien === 0);
  });

  it("hanya HP dalam daftar yang diputus; HP lain tetap tersambung", async () => {
    const env = await siapkan();
    const post = await dosenPost(env);
    const a = await hpSiap(env, A);
    const b = await hpSiap(env, B);
    expect((await post(urlMassal, { device_ids: [A] })).json()).toEqual({ removed: 1, skipped: 0 });
    await vi_waitFor(() => a.tertutup());
    await tunggu(150);
    expect(b.c.connected).toBe(true);
    expect(tipePerintah(b, B, "dikeluarkan")).toHaveLength(0);
  });

  it("ID asing menolak seluruh permintaan: HP sah tetap tersambung dan tidak menerima apa pun", async () => {
    const env = await siapkan();
    const post = await dosenPost(env);
    const a = await hpSiap(env, A);
    const res = await post(urlMassal, { device_ids: [A, "tidakada1"] });
    expect(res.statusCode).toBe(404);
    await tunggu(150);
    expect(a.c.connected).toBe(true);
    expect(tipePerintah(a, A, "dikeluarkan")).toHaveLength(0);
    expect(env.repo.ambilPerangkat(A)!.dicabut_pada).toBeNull();
    expect(peristiwa(env.repo, "dikeluarkan")).toEqual([]);
  });

  it("hilang dari statistik: jumlah HP online turun ke 0 pada siaran berikutnya", async () => {
    const env = await siapkan();
    const post = await dosenPost(env);
    const t = await tokenMonitor(env);
    const mon = await sambung(env, { clientId: t.monitor_id, password: t.token });
    await langganan(mon, `kelas/${SESI}/#`);
    await hpSiap(env, A);
    await hpSiap(env, B);
    await vi_waitFor(() => env.repo.ambilPerangkat(A)!.status === "online" && env.repo.ambilPerangkat(B)!.status === "online");
    const statistikTerakhir = () => skemaStatistik.parse(JSON.parse(mon.pesan.filter((p) => p.topic === topikSesi(SESI, "statistik")).at(-1)!.isi));
    env.app.mqtt.agregator.tick();
    await vi_waitFor(() => mon.pesan.some((p) => p.topic === topikSesi(SESI, "statistik")));
    expect(statistikTerakhir().online.hp).toBe(2);

    expect((await post(urlMassal, { device_ids: [A, B] })).statusCode).toBe(200);
    const sebelum = mon.pesan.filter((p) => p.topic === topikSesi(SESI, "statistik")).length;
    env.app.mqtt.agregator.tick();
    await vi_waitFor(() => mon.pesan.filter((p) => p.topic === topikSesi(SESI, "statistik")).length > sebelum);
    expect(statistikTerakhir().online.hp).toBe(0);
  });

  it("hilang dari leaderboard tantangan: HP yang dikeluarkan massal tidak masuk papan dan hasil akhir", async () => {
    const env = await siapkan();
    const post = await dosenPost(env);
    const a = await hpSiap(env, A);
    const b = await hpSiap(env, B);
    const mulai = { action: "mulai", kind: "lompat_n", target: 10, duration_s: 10 };
    const id = (await post(`/api/dosen/sesi/${SESI}/tantangan`, mulai)).json().id as string;
    env.jam.t += 4000;
    for (const [k, hid, n] of [[a, A, 7], [b, B, 4]] as const) {
      k.c.publish(topikTelemetri(hid), telemetriSah(0, { ts: env.jam.t, activity: "lompat", jumps: n }), { qos: 0 });
    }
    const papan = () => env.app.mqtt.tantangan.leaderboard(SESI, new Map([[A, "Hp0"], [B, "Hp1"]]), 5);
    await vi_waitFor(() => papan()?.length === 2);
    expect((await post(urlMassal, { device_ids: [A, B] })).statusCode).toBe(200);
    expect(papan()).toEqual([]);
    await post(`/api/dosen/sesi/${SESI}/tantangan`, { action: "batal" });
    expect(env.repo.hasilTantangan(id)).toEqual([]);
  });

  it("galat keluarkanPerangkat untuk HP pertama: HP kedua tetap diputus dan jawaban tetap 200", async () => {
    const log: string[] = [];
    const env = await siapkan({ tampungLog: log });
    const post = await dosenPost(env);
    const a = await hpSiap(env, A);
    const b = await hpSiap(env, B);
    const asli = env.app.mqtt.keluarkanPerangkat.bind(env.app.mqtt);
    vi.spyOn(env.app.mqtt, "keluarkanPerangkat").mockImplementation((sesi, id) => {
      if (id === A) throw new Error("mqtt rusak (tiruan)");
      asli(sesi, id);
    });
    const res = await post(urlMassal, { device_ids: [A, B] });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ removed: 2, skipped: 0 });
    await vi_waitFor(() => b.tertutup());
    expect(tipePerintah(b, B, "dikeluarkan").length).toBeLessThanOrEqual(1);
    expect(log.join("").split("\n").filter((l) => l.includes("putuskan perangkat yang dikeluarkan gagal"))).toHaveLength(1);
    // A memang tidak diputus oleh tiruan, tetapi sudah dicabut di DB sehingga tidak bisa sambung ulang
    expect(env.repo.ambilPerangkat(A)!.dicabut_pada).not.toBeNull();
    expect(a.c.connected).toBe(true);
  });

  it("finally: ingest.lupakanPerangkat melempar, klien tetap diputus (lewat rute: jawaban 204 dan log galat)", async () => {
    const log: string[] = [];
    const env = await siapkan({ tampungLog: log });
    const post = await dosenPost(env);
    const a = await hpSiap(env, A);
    vi.spyOn(env.app.mqtt.ingest, "lupakanPerangkat").mockImplementation(() => {
      throw new Error("ingest rusak (tiruan)");
    });
    const res = await post(`/api/dosen/perangkat/${A}/keluarkan`);
    expect(res.statusCode).toBe(204);
    await vi_waitFor(() => a.tertutup());
    expect(log.join("").split("\n").filter((l) => l.includes("putuskan perangkat yang dikeluarkan gagal"))).toHaveLength(1);
  });

  it("finally: dipanggil langsung, ingest.lupakanPerangkat melempar -> galat tetap muncul, tetapi klien tetap diputus", async () => {
    const env = await siapkan();
    const a = await hpSiap(env, A);
    env.repo.cabutPerangkat(A, AWAL + 1);
    vi.spyOn(env.app.mqtt.ingest, "lupakanPerangkat").mockImplementation(() => {
      throw new Error("ingest rusak (tiruan)");
    });
    expect(() => env.app.mqtt.keluarkanPerangkat(SESI, A)).toThrow(/ingest rusak/);
    await vi_waitFor(() => a.tertutup());
  });

  it("finally: tantangan.lupakanPerangkat melempar, klien tetap diputus", async () => {
    const env = await siapkan();
    const a = await hpSiap(env, A);
    env.repo.cabutPerangkat(A, AWAL + 1);
    vi.spyOn(env.app.mqtt.tantangan, "lupakanPerangkat").mockImplementation(() => {
      throw new Error("tantangan rusak (tiruan)");
    });
    expect(() => env.app.mqtt.keluarkanPerangkat(SESI, A)).toThrow(/tantangan rusak/);
    await vi_waitFor(() => a.tertutup());
  });

  it("finally: terbitkan melempar, klien tetap diputus", async () => {
    const env = await siapkan();
    const a = await hpSiap(env, A);
    env.repo.cabutPerangkat(A, AWAL + 1);
    vi.spyOn(env.app.mqtt, "terbitkan").mockImplementation(() => {
      throw new Error("terbit rusak (tiruan)");
    });
    expect(() => env.app.mqtt.keluarkanPerangkat(SESI, A)).toThrow(/terbit rusak/);
    await vi_waitFor(() => a.tertutup());
  });

  it("review 3.8d Rendah 1: terbitkan melempar, ingest dan mesin tantangan tetap melupakan HP itu", async () => {
    const env = await siapkan();
    await hpSiap(env, A);
    env.repo.cabutPerangkat(A, AWAL + 1);
    vi.spyOn(env.app.mqtt, "terbitkan").mockImplementation(() => {
      throw new Error("terbit rusak (tiruan)");
    });
    const ingest = vi.spyOn(env.app.mqtt.ingest, "lupakanPerangkat");
    const mesin = vi.spyOn(env.app.mqtt.tantangan, "lupakanPerangkat");
    expect(() => env.app.mqtt.keluarkanPerangkat(SESI, A)).toThrow(/terbit rusak/);
    expect(ingest).toHaveBeenCalledWith(A);
    expect(mesin).toHaveBeenCalledWith(SESI, A);
  });
});

describe("broker: ganti nama ujung-ke-ujung (3.8d, K12)", () => {
  async function dosenPatch(env: Lingkungan) {
    const res = await env.app.inject({
      method: "POST",
      url: "/api/dosen/login",
      remoteAddress: "127.0.0.1",
      headers: { origin: ORIGIN },
      payload: { password: SANDI },
    });
    const cookie = `dosen=${res.cookies.find((x) => x.name === "dosen")!.value}`;
    return (id: string, nickname: unknown) =>
      env.app.inject({
        method: "PATCH",
        url: `/api/dosen/perangkat/${id}`,
        headers: { cookie, origin: ORIGIN },
        payload: { nickname } as object,
      });
  }
  const hpSiap = async (env: Lingkungan, id: string) => {
    const k = await sambungSah(env, id);
    expect(await langganan(k, topikPerintah(id))).toBe(1);
    return k;
  };
  const perintahNama = (k: Klien, id: string) =>
    k.pesan
      .filter((p) => p.topic === topikPerintah(id))
      .map((p) => JSON.parse(p.isi) as Record<string, unknown>)
      .filter((p) => p.type === "nama_diganti");
  const statistikDi = (k: Klien) =>
    k.pesan.filter((p) => p.topic === topikSesi(SESI, "statistik")).map((p) => skemaStatistik.parse(JSON.parse(p.isi)));

  it("HP menerima nama_diganti yang lolos skemaPerintah dengan nickname baru; HP lain tidak menerima", async () => {
    const env = await siapkan();
    const patch = await dosenPatch(env);
    const a = await hpSiap(env, A);
    const b = await hpSiap(env, B);
    const res = await patch(A, "Bagus");
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ device_id: A, nickname: "Bagus" });
    await vi_waitFor(() => perintahNama(a, A).length === 1);
    const pesan = perintahNama(a, A)[0];
    expect(skemaPerintah.safeParse(pesan).success).toBe(true);
    expect(pesan).toMatchObject({ v: 1, type: "nama_diganti", nickname: "Bagus" });
    await tunggu(150);
    expect(b.pesan).toHaveLength(0);
    expect(a.pesan).toHaveLength(1);
  });

  it("nama yang dinormalkan NFKC itulah yang dikirim ke HP", async () => {
    const env = await siapkan();
    const patch = await dosenPatch(env);
    const a = await hpSiap(env, A);
    expect((await patch(A, "Ｂａｇｕｓ")).statusCode).toBe(200);
    await vi_waitFor(() => perintahNama(a, A).length === 1);
    expect(perintahNama(a, A)[0]).toMatchObject({ nickname: "Bagus" });
  });

  it("permintaan ditolak (nama dipakai atau kasar) tidak mengirim perintah apa pun", async () => {
    const env = await siapkan();
    const patch = await dosenPatch(env);
    const a = await hpSiap(env, A);
    expect((await patch(A, "Hp1")).statusCode).toBe(409);
    expect((await patch(A, "Anjing")).statusCode).toBe(400);
    await tunggu(150);
    expect(a.pesan).toHaveLength(0);
  });

  it("HP yang sedang offline: ganti nama tetap 200 (perintah hanya tidak terkirim), DB berubah", async () => {
    const env = await siapkan();
    const patch = await dosenPatch(env);
    const res = await patch(A, "Bagus");
    expect(res.statusCode).toBe(200);
    expect(env.repo.ambilPerangkat(A)!.nama_panggilan).toBe("Bagus");
  });

  it("monitor yang berlangganan kelas/{sesi}/# tidak menerima nama_diganti", async () => {
    const env = await siapkan();
    const patch = await dosenPatch(env);
    const a = await hpSiap(env, A);
    const t = await tokenMonitor(env);
    const mon = await sambungSah(env, t.monitor_id, { password: t.token });
    expect(await langganan(mon, `kelas/${SESI}/#`, 0)).toBe(0);
    expect((await patch(A, "Bagus")).statusCode).toBe(200);
    await vi_waitFor(() => perintahNama(a, A).length === 1);
    // penanda sesudah perintah: bila perintah salah diteruskan, ia sudah sampai lebih dulu
    env.app.mqtt.terbitkan(topikSesi(SESI, "siaran"), { v: 1, ts: AWAL, type: "uji" }, 0);
    await vi_waitFor(() => mon.pesan.some((p) => p.topic === topikSesi(SESI, "siaran") && p.isi.includes('"uji"')));
    expect(mon.pesan.filter((p) => p.topic.endsWith("/perintah"))).toHaveLength(0);
    expect(mon.pesan.some((p) => p.isi.includes("Bagus") && p.topic.endsWith("/perintah"))).toBe(false);
  });

  it("authorizeForward: nama_diganti hanya diteruskan ke HP pemiliknya, ditahan untuk monitor dan HP lain", async () => {
    const env = await siapkan();
    await hpSiap(env, A);
    await hpSiap(env, B);
    const t = await tokenMonitor(env);
    await sambungSah(env, t.monitor_id, { password: t.token });
    const aedes = env.app.mqtt.aedes;
    const klien = (aedes as unknown as { clients: unknown }).clients as Record<string, Parameters<NonNullable<typeof aedes.authorizeForward>>[0]>;
    const paket = JSON.stringify({ v: 1, id: "c7f2k9", ts: AWAL, type: "nama_diganti", nickname: "Bagus" });
    const p = { cmd: "publish", topic: topikPerintah(A), payload: Buffer.from(paket), qos: 1, retain: false, dup: false } as Parameters<
      NonNullable<typeof aedes.authorizeForward>
    >[1];
    const teruskan = aedes.authorizeForward!.bind(aedes);
    expect(teruskan(klien[A]!, p)).not.toBeNull();
    expect(teruskan(klien[B]!, p)).toBeNull();
    expect(teruskan(klien[t.monitor_id]!, p)).toBeNull();
  });

  it("leaderboard memakai nama baru setelah tick berikutnya dan nama lama hilang", async () => {
    const env = await siapkan();
    const patch = await dosenPatch(env);
    const a = await hpSiap(env, A);
    const t = await tokenMonitor(env);
    const mon = await sambungSah(env, t.monitor_id, { password: t.token });
    await langganan(mon, `kelas/${SESI}/#`, 0);
    a.c.publish(topikTelemetri(A), telemetriSah(0, { ts: env.jam.t, activity: "jalan", steps: 5 }), { qos: 0 });
    await vi_waitFor(() => (env.app.mqtt.ingest.ambilKeadaan(A)?.langkahTotal ?? 0) >= 5);

    env.app.mqtt.agregator.tick();
    await vi_waitFor(() => statistikDi(mon).length >= 1);
    expect(statistikDi(mon).at(-1)!.leaderboard.map((e) => e.nickname)).toEqual(["Hp0"]);

    expect((await patch(A, "Bagus")).statusCode).toBe(200);
    const sebelum = statistikDi(mon).length;
    env.app.mqtt.agregator.tick();
    await vi_waitFor(() => statistikDi(mon).length > sebelum);
    const papan = statistikDi(mon).at(-1)!.leaderboard;
    expect(papan.map((e) => e.nickname)).toEqual(["Bagus"]);
    expect(papan[0]).toMatchObject({ value: 5, rank: 1 });
    expect(JSON.stringify(papan)).not.toContain("Hp0");
  });
});

describe("perangkat virtual: jalur telemetri (3.9b, T10)", () => {
  const V1 = "virt0001";
  const V2 = "virt0002";
  const tambahVirtual = (env: Lingkungan) => env.repo.tambahVirtual(SESI, [V1, V2], "virtual", AWAL);
  const jumlahJendela = (env: Lingkungan) =>
    (env.db.prepare("SELECT COUNT(*) AS n FROM jendela_aktivitas").get() as { n: number }).n;

  async function monitorSiap(env: Lingkungan) {
    const t = await tokenMonitor(env);
    const mon = await sambungSah(env, t.monitor_id, { password: t.token });
    expect(await langganan(mon, `kelas/${SESI}/#`, 0)).toBe(0);
    return mon;
  }
  /** Penanda siaran: saat penanda sampai, pesan yang diterbitkan sebelumnya pasti sudah sampai juga. */
  const tandaiSampai = async (env: Lingkungan, mon: Klien) => {
    env.app.mqtt.terbitkan(topikSesi(SESI, "siaran"), { v: 1, ts: AWAL, type: "uji" }, 0);
    await vi_waitFor(() => mon.pesan.some((p) => p.topic === topikSesi(SESI, "siaran") && p.isi.includes('"uji"')));
  };

  it("telemetri sah diteruskan ke monitor (baterai jadi null, S-2), dan masuk keadaan ingest", async () => {
    const env = await siapkan();
    tambahVirtual(env);
    const mon = await monitorSiap(env);
    const isi = objekTelemetri(0, { activity: "jalan", steps: 3, mag_std: 1.5, dom_freq_hz: 1.8 });
    expect(env.app.mqtt.terbitkanVirtual(SESI, V1, isi)).toEqual({ ok: true });
    await vi_waitFor(() => mon.pesan.some((p) => p.topic === topikTelemetri(V1)));
    // 3.10 S-2 (C13): semua kolom sama persis kecuali battery, yang tidak pernah sampai ke proyektor.
    expect(JSON.parse(mon.pesan.find((p) => p.topic === topikTelemetri(V1))!.isi)).toEqual({ ...isi, battery: null });
    const k = env.app.mqtt.ingest.ambilKeadaan(V1)!;
    expect(k.langkahTotal).toBe(3);
    expect(k.aktivitasTerakhir).toBe("jalan");
  });

  it("telemetri yang gagal skema dibuang: tidak diteruskan, dicatat tolak_skema", async () => {
    const env = await siapkan();
    tambahVirtual(env);
    const mon = await monitorSiap(env);
    const h = env.app.mqtt.terbitkanVirtual(SESI, V1, objekTelemetri(0, { steps: 3, activity: "lompat" }));
    expect(h.ok).toBe(false);
    await tandaiSampai(env, mon);
    expect(mon.pesan.filter((p) => p.topic === topikTelemetri(V1))).toHaveLength(0);
    expect(peristiwa(env.repo, "tolak_skema")).toHaveLength(1);
  });

  it("ID yang bukan virtual aktif milik sesi aktif ditolak 'bukan_virtual' tanpa menyentuh ingest", async () => {
    const env = await siapkan();
    tambahVirtual(env);
    const spy = vi.spyOn(env.app.mqtt.ingest, "terima");
    const t = objekTelemetri(0);
    expect(env.app.mqtt.terbitkanVirtual(SESI, A, t)).toEqual({ ok: false, alasan: "bukan_virtual" });
    expect(env.app.mqtt.terbitkanVirtual(SESI, "tidakada1", t)).toEqual({ ok: false, alasan: "bukan_virtual" });
    expect(env.app.mqtt.terbitkanVirtual("sesilain1", V1, t)).toEqual({ ok: false, alasan: "bukan_virtual" });
    env.repo.hapusVirtual(SESI, AWAL);
    expect(env.app.mqtt.terbitkanVirtual(SESI, V1, t)).toEqual({ ok: false, alasan: "bukan_virtual" });
    expect(spy).not.toHaveBeenCalled();
  });

  it("virtual milik sesi lain (sudah selesai) tidak bisa dipakai lewat sesi aktif", async () => {
    const env = await siapkan();
    tambahVirtual(env);
    env.db
      .prepare("INSERT INTO sesi (id, kode, judul, status, dibuat_pada, selesai_pada) VALUES (?,?,?,'selesai',?,?)")
      .run("sesilama", "XYZ234", "Lama", AWAL, AWAL + 1);
    env.repo.tambahVirtual("sesilama", ["virtlama"], "virtual", AWAL);
    const spy = vi.spyOn(env.app.mqtt.ingest, "terima");
    expect(env.app.mqtt.terbitkanVirtual(SESI, "virtlama", objekTelemetri(0))).toEqual({ ok: false, alasan: "bukan_virtual" });
    expect(env.app.mqtt.virtualOnline(SESI, ["virtlama"])).toBe(0);
    expect(spy).not.toHaveBeenCalled();
  });

  it("sesi berakhir: virtual tidak bisa terbit lagi", async () => {
    const env = await siapkan();
    tambahVirtual(env);
    env.repo.akhiriSesi(SESI, AWAL + 1);
    expect(env.app.mqtt.terbitkanVirtual(SESI, V1, objekTelemetri(0))).toEqual({ ok: false, alasan: "bukan_virtual" });
  });

  it("payload > 1 KB atau bukan JSON ditolak sebelum ingest", async () => {
    const env = await siapkan();
    tambahVirtual(env);
    const spy = vi.spyOn(env.app.mqtt.ingest, "terima");
    const besar = { ...objekTelemetri(0), isi: "x".repeat(1100) };
    expect(env.app.mqtt.terbitkanVirtual(SESI, V1, besar)).toEqual({ ok: false, alasan: "ukuran" });
    expect(env.app.mqtt.terbitkanVirtual(SESI, V1, undefined)).toEqual({ ok: false, alasan: "json" });
    const siklus: Record<string, unknown> = {};
    siklus.diri = siklus;
    expect(env.app.mqtt.terbitkanVirtual(SESI, V1, siklus)).toEqual({ ok: false, alasan: "json" });
    expect(spy).not.toHaveBeenCalled();
  });

  it("bawaan (SIMPAN_VIRTUAL=0): jendela virtual tidak ditulis ke DB, jendela HP tetap", async () => {
    const env = await siapkan();
    tambahVirtual(env);
    expect(env.app.mqtt.terbitkanVirtual(SESI, V1, objekTelemetri(0)).ok).toBe(true);
    env.app.mqtt.ingest.flush();
    expect(jumlahJendela(env)).toBe(0);
    expect(env.repo.ambilPerangkat(V1)!.terakhir_terlihat).toBeNull();
  });

  it("SIMPAN_VIRTUAL=1: jendela virtual ditulis ke DB", async () => {
    const env = await siapkan({ simpanVirtual: true });
    tambahVirtual(env);
    expect(env.app.mqtt.terbitkanVirtual(SESI, V1, objekTelemetri(0)).ok).toBe(true);
    env.app.mqtt.ingest.flush();
    expect(jumlahJendela(env)).toBe(1);
  });

  it("virtualOnline/Offline: status DB berubah (online.virtual), tanpa peristiwa status per perangkat", async () => {
    const env = await siapkan();
    tambahVirtual(env);
    expect(env.app.mqtt.virtualOnline(SESI, [V1, V2, A, "tidakada1"])).toBe(2);
    expect(env.repo.hitungOnline(SESI, "virtual")).toBe(2);
    expect(env.repo.ambilPerangkat(A)!.status).toBe("offline");
    expect(env.app.mqtt.virtualOffline(SESI, [V1])).toBe(1);
    expect(env.repo.hitungOnline(SESI, "virtual")).toBe(1);
    env.app.mqtt.bersihkanBerkala();
    for (const j of ["online", "offline", "latar"]) expect(peristiwa(env.repo, j)).toHaveLength(0);
  });

  it("K8: telemetri virtual tidak masuk mesin tantangan", async () => {
    const env = await siapkan();
    tambahVirtual(env);
    const spy = vi.spyOn(env.app.mqtt.tantangan, "telemetri");
    expect(env.app.mqtt.terbitkanVirtual(SESI, V1, objekTelemetri(0, { activity: "lompat", jumps: 2 })).ok).toBe(true);
    expect(spy).not.toHaveBeenCalled();
  });

  it("dihitung di metrik L2 (pesan masuk), tetapi tidak di statistik HP (activities/total)", async () => {
    const env = await siapkan();
    tambahVirtual(env);
    env.app.mqtt.virtualOnline(SESI, [V1]);
    expect(env.app.mqtt.terbitkanVirtual(SESI, V1, objekTelemetri(0, { activity: "jalan", steps: 4, mag_std: 1.5, dom_freq_hz: 1.8 })).ok).toBe(true);
    expect(env.app.mqtt.penghitung.ambil(SESI).pesanMasuk).toBe(1);
    const terbit = vi.spyOn(env.app.mqtt, "terbitkan");
    env.app.mqtt.agregator.tick();
    const st = terbit.mock.calls.find((c) => c[0] === topikSesi(SESI, "statistik"))![1] as {
      online: { hp: number; virtual: number };
      activities: Record<string, number>;
      total_steps: number;
    };
    expect(st.online).toEqual({ hp: 0, virtual: 1 });
    expect(st.activities.jalan).toBe(0);
    expect(st.total_steps).toBe(0);
  });
  // --- tambahan QA 3.9b ---

  const mintaKlienAedes = (env: Lingkungan, id: string) => {
    const aedes = env.app.mqtt.aedes;
    const klien = (aedes as unknown as { clients: unknown }).clients as Record<string, Parameters<NonNullable<typeof aedes.authorizeForward>>[0]>;
    return { aedes, c: klien[id]! };
  };
  const paketTel = (topic: string, payload: Buffer) =>
    ({ cmd: "publish", topic, payload, qos: 0, retain: false, dup: false }) as Parameters<
      NonNullable<ReturnType<typeof mintaKlienAedes>["aedes"]["authorizeForward"]>
    >[1];
  const telDiMonitor = (mon: Klien, id: string) => mon.pesan.filter((p) => p.topic === topikTelemetri(id));

  it("HP biasa (A) tidak pernah menerima telemetri virtual, dan tidak boleh berlangganan topiknya", async () => {
    const env = await siapkan();
    tambahVirtual(env);
    const a = await sambungSah(env, A);
    expect(await langganan(a, topikSesi(SESI, "siaran"))).toBe(1);
    expect(await langganan(a, topikPerintah(A))).toBe(1);
    expect(await langganan(a, topikTelemetri(V1), 0)).toBe(128);
    expect(await langganan(a, `kelas/${SESI}/#`, 0)).toBe(128);
    const mon = await monitorSiap(env);
    expect(env.app.mqtt.terbitkanVirtual(SESI, V1, objekTelemetri(0)).ok).toBe(true);
    await vi_waitFor(() => telDiMonitor(mon, V1).length === 1); // monitor menerima
    await tandaiSampai(env, mon);
    expect(a.pesan.filter((p) => p.topic.includes("/telemetri"))).toHaveLength(0);
    expect(a.pesan.filter((p) => p.topic === topikTelemetri(V1))).toHaveLength(0);
  });

  it("payload yang diteruskan sama dengan JSON telemetri yang dikirim, kecuali battery null (S-2)", async () => {
    const env = await siapkan();
    tambahVirtual(env);
    const mon = await monitorSiap(env);
    const isi = objekTelemetri(0, { activity: "jalan", steps: 3, mag_std: 1.5, dom_freq_hz: 1.8, mag_mean: 9.8123456 });
    expect(env.app.mqtt.terbitkanVirtual(SESI, V1, isi).ok).toBe(true);
    await vi_waitFor(() => telDiMonitor(mon, V1).length === 1);
    expect(telDiMonitor(mon, V1)[0]!.isi).toBe(JSON.stringify({ ...isi, battery: null }));
  });

  it("authorizeForward: payload yang lolos ingest diteruskan, yang ditolak ingest tidak (dicek langsung)", async () => {
    const env = await siapkan();
    tambahVirtual(env);
    await monitorSiap(env);
    const spy = vi.spyOn(env.app.mqtt.ingest, "terima");
    const terbit = vi.spyOn(env.app.mqtt.aedes, "publish");
    const ok = env.app.mqtt.terbitkanVirtual(SESI, V1, objekTelemetri(0));
    const buruk = env.app.mqtt.terbitkanVirtual(SESI, V1, objekTelemetri(1, { steps: 3, activity: "lompat" }));
    expect(ok.ok).toBe(true);
    expect(buruk.ok).toBe(false);
    expect(spy).toHaveBeenCalledTimes(2);
    const payloadOk = spy.mock.calls[0]![2] as Buffer;
    const payloadBuruk = spy.mock.calls[1]![2] as Buffer;
    const t = await tokenMonitor(env);
    await sambungSah(env, t.monitor_id, { password: t.token });
    const { aedes, c } = mintaKlienAedes(env, t.monitor_id);
    const teruskan = aedes.authorizeForward!.bind(aedes);
    // 3.10 S-2: yang didaftarkan lolos adalah SALINAN tanpa baterai yang benar-benar diterbitkan.
    await vi_waitFor(() => terbit.mock.calls.some(([p]) => p.topic === topikTelemetri(V1)));
    const terusan = terbit.mock.calls.find(([p]) => p.topic === topikTelemetri(V1))![0].payload as Buffer;
    expect(JSON.parse(terusan.toString()).battery).toBeNull();
    expect(teruskan(c, paketTel(topikTelemetri(V1), terusan))).not.toBeNull();
    // payload ASLI (masih berisi baterai) tidak pernah diteruskan, walau lolos ingest
    expect(JSON.parse(payloadOk.toString()).battery).toBe(0.8);
    expect(teruskan(c, paketTel(topikTelemetri(V1), payloadOk))).toBeNull();
    expect(teruskan(c, paketTel(topikTelemetri(V1), payloadBuruk))).toBeNull();
    // salinan isi yang sama tetapi Buffer lain tidak dikenali (hanya Buffer yang didaftarkan server)
    expect(teruskan(c, paketTel(topikTelemetri(V1), Buffer.from(terusan)))).toBeNull();
  });

  it("ditolak skema atau ember: tidak ada yang terbit ke monitor (dengan penanda urutan)", async () => {
    const env = await siapkan();
    tambahVirtual(env);
    const mon = await monitorSiap(env);
    for (let i = 0; i < 3; i++) expect(env.app.mqtt.terbitkanVirtual(SESI, V1, objekTelemetri(i, { steps: 3, activity: "lompat" })).ok).toBe(false);
    await tandaiSampai(env, mon);
    expect(telDiMonitor(mon, V1)).toHaveLength(0);
  });

  it("ember pesan (40, +2/dtk) berlaku untuk virtual: pesan ke-41 'pesan', pulih setelah 1 dtk, dan hanya yang lolos terbit", async () => {
    const env = await siapkan();
    tambahVirtual(env);
    const mon = await monitorSiap(env);
    for (let i = 0; i < 40; i++) expect(env.app.mqtt.terbitkanVirtual(SESI, V1, objekTelemetri(i)).ok, `pesan ${i}`).toBe(true);
    expect(env.app.mqtt.terbitkanVirtual(SESI, V1, objekTelemetri(40))).toEqual({ ok: false, alasan: "pesan" });
    // ember perangkat virtual lain terpisah
    expect(env.app.mqtt.terbitkanVirtual(SESI, V2, objekTelemetri(0)).ok).toBe(true);
    env.jam.t += 1000;
    expect(env.app.mqtt.terbitkanVirtual(SESI, V1, objekTelemetri(41)).ok).toBe(true);
    await tandaiSampai(env, mon);
    expect(telDiMonitor(mon, V1)).toHaveLength(41);
    expect(telDiMonitor(mon, V2)).toHaveLength(1);
    expect(peristiwa(env.repo, "tolak_rate").length).toBeGreaterThanOrEqual(1);
  });

  it("ember keras habis: alasan 'putus', tidak melempar, tidak ada koneksi yang diputus, HP lain tetap tersambung", async () => {
    const env = await siapkan();
    tambahVirtual(env);
    const a = await sambungSah(env, A);
    const sebelum = env.app.mqtt.jumlahKlien;
    const hasil: string[] = [];
    expect(() => {
      for (let i = 0; i < 260; i++) {
        const h = env.app.mqtt.terbitkanVirtual(SESI, V1, objekTelemetri(i));
        if (!h.ok) hasil.push(h.alasan);
      }
    }).not.toThrow();
    expect(hasil).toContain("pesan");
    expect(hasil).toContain("putus");
    expect(env.app.mqtt.jumlahKlien).toBe(sebelum);
    expect(a.tertutup()).toBe(false);
  });

  it("DELETE …/virtual: telemetri virtual sesudahnya ditolak 'bukan_virtual' dan keadaan ingest dilupakan", async () => {
    const env = await siapkan();
    tambahVirtual(env);
    const mon = await monitorSiap(env);
    expect(env.app.mqtt.terbitkanVirtual(SESI, V1, objekTelemetri(0)).ok).toBe(true);
    expect(env.app.mqtt.ingest.ambilKeadaan(V1)).toBeDefined();
    const panggil = await dosen(env);
    const res = await panggil("DELETE", `/api/dosen/sesi/${SESI}/virtual`);
    expect(res.statusCode).toBe(200);
    expect(env.app.mqtt.ingest.ambilKeadaan(V1)).toBeUndefined();
    expect(env.app.mqtt.terbitkanVirtual(SESI, V1, objekTelemetri(1))).toEqual({ ok: false, alasan: "bukan_virtual" });
    expect(env.app.mqtt.virtualOnline(SESI, [V1, V2])).toBe(0);
    await tandaiSampai(env, mon);
    expect(telDiMonitor(mon, V1)).toHaveLength(1); // hanya yang sebelum dihapus
  });

  it("urutan: telemetri virtual yang diterbitkan sebelum siaran server sampai ke monitor lebih dulu", async () => {
    const env = await siapkan();
    tambahVirtual(env);
    const mon = await monitorSiap(env);
    const siaran = (n: number) => env.app.mqtt.terbitkan(topikSesi(SESI, "siaran"), { v: 1, ts: AWAL, type: `urut${n}` }, 0);
    expect(env.app.mqtt.terbitkanVirtual(SESI, V1, objekTelemetri(0)).ok).toBe(true);
    siaran(1);
    expect(env.app.mqtt.terbitkanVirtual(SESI, V2, objekTelemetri(0)).ok).toBe(true);
    siaran(2);
    await vi_waitFor(() => mon.pesan.some((p) => p.isi.includes('"urut2"')));
    const urutan = mon.pesan.map((p) => (p.topic === topikSesi(SESI, "siaran") ? (JSON.parse(p.isi) as { type: string }).type : p.topic));
    expect(urutan).toEqual([topikTelemetri(V1), "urut1", topikTelemetri(V2), "urut2"]);
  });

  it("telemetri virtual tidak retained: monitor yang baru bergabung tidak menerimanya", async () => {
    const env = await siapkan();
    tambahVirtual(env);
    const mon1 = await monitorSiap(env);
    expect(env.app.mqtt.terbitkanVirtual(SESI, V1, objekTelemetri(0)).ok).toBe(true);
    await vi_waitFor(() => telDiMonitor(mon1, V1).length === 1);
    expect(await adaRetained(env, topikTelemetri(V1))).toBe(false);
    const mon2 = await monitorSiap(env);
    await tandaiSampai(env, mon2);
    expect(telDiMonitor(mon2, V1)).toHaveLength(0);
  });

  it("batas ukuran: tepat 1024 byte lolos pengecekan ukuran, 1025 byte ditolak 'ukuran' sebelum ingest dan penghitung", async () => {
    const env = await siapkan();
    tambahVirtual(env);
    const spy = vi.spyOn(env.app.mqtt.ingest, "terima");
    const dengan = (panjang: number) => {
      const dasar = objekTelemetri(0) as Record<string, unknown>;
      const kosong = JSON.stringify({ ...dasar, x: "" }).length;
      return { ...dasar, x: "y".repeat(panjang - kosong) };
    };
    const b1025 = dengan(1025);
    expect(Buffer.byteLength(JSON.stringify(b1025))).toBe(1025);
    expect(env.app.mqtt.terbitkanVirtual(SESI, V1, b1025)).toEqual({ ok: false, alasan: "ukuran" });
    expect(spy).not.toHaveBeenCalled();
    expect(env.app.mqtt.penghitung.ambil(SESI).pesanMasuk).toBe(0);
    const b1024 = dengan(1024);
    expect(Buffer.byteLength(JSON.stringify(b1024))).toBe(1024);
    const h = env.app.mqtt.terbitkanVirtual(SESI, V1, b1024);
    expect(spy).toHaveBeenCalledTimes(1); // lolos cek ukuran, ditolak ingest (field asing) atau diterima
    expect(h.ok === true || h.alasan !== "ukuran").toBe(true);
    expect(env.app.mqtt.penghitung.ambil(SESI).pesanMasuk).toBe(1);
  });

  it("galat tak terduga di ingest: dikembalikan sebagai 'galat', tidak melempar, tidak diteruskan", async () => {
    const env = await siapkan();
    tambahVirtual(env);
    const mon = await monitorSiap(env);
    vi.spyOn(env.app.mqtt.ingest, "terima").mockImplementation(() => {
      throw new Error("rusak");
    });
    expect(env.app.mqtt.terbitkanVirtual(SESI, V1, objekTelemetri(0))).toEqual({ ok: false, alasan: "galat" });
    await tandaiSampai(env, mon);
    expect(telDiMonitor(mon, V1)).toHaveLength(0);
  });

  it("galat DB saat cek virtual: terbitkanVirtual 'galat', virtualOnline/Offline tidak melempar (review 3.9b, temuan 2)", async () => {
    const env = await siapkan();
    tambahVirtual(env);
    const spyTerima = vi.spyOn(env.app.mqtt.ingest, "terima");
    const spyBaru = vi.spyOn(env.app.mqtt.ingest, "koneksiBaru");
    const spyAmbil = vi.spyOn(env.repo, "ambilPerangkat").mockImplementation(() => {
      throw new Error("database is closed");
    });
    expect(env.app.mqtt.terbitkanVirtual(SESI, V1, objekTelemetri(0))).toEqual({ ok: false, alasan: "galat" });
    expect(env.app.mqtt.virtualOnline(SESI, [V1, V2])).toBe(0);
    expect(env.app.mqtt.virtualOffline(SESI, [V1, V2])).toBe(0);
    expect(spyTerima).not.toHaveBeenCalled();
    expect(spyBaru).not.toHaveBeenCalled();
    // Galat hanya untuk satu ID: ID lainnya tetap diproses.
    spyAmbil.mockRestore();
    const asli = env.repo.ambilPerangkat.bind(env.repo);
    vi.spyOn(env.repo, "ambilPerangkat").mockImplementation((id: string) => {
      if (id === V1) throw new Error("SQLITE_BUSY");
      return asli(id);
    });
    expect(env.app.mqtt.virtualOnline(SESI, [V1, V2])).toBe(1);
    expect(env.app.mqtt.ingest.ambilKeadaan(V2)?.status).toBe("online");
    expect(env.app.mqtt.ingest.ambilKeadaan(V1)).toBeUndefined();
  });

  it("virtualOnline/Offline: ID bukan virtual, virtual sesi lain, atau dicabut dilewati; sesi berakhir mengembalikan 0", async () => {
    const env = await siapkan();
    tambahVirtual(env);
    expect(env.app.mqtt.virtualOnline("sesilain1", [V1, V2])).toBe(0);
    expect(env.app.mqtt.virtualOnline(SESI, [])).toBe(0);
    expect(env.app.mqtt.virtualOnline(SESI, [V1, A, B])).toBe(1);
    expect(env.repo.ambilPerangkat(A)!.status).toBe("offline");
    env.repo.akhiriSesi(SESI, AWAL + 1);
    expect(env.app.mqtt.virtualOnline(SESI, [V2])).toBe(0);
    expect(env.app.mqtt.virtualOffline(SESI, [V1])).toBe(0);
  });

  it("telemetri virtual dihitung di metrik: pesanMasuk dan waktuProses, termasuk yang ditolak skema", async () => {
    const env = await siapkan();
    tambahVirtual(env);
    const waktu = vi.spyOn(env.app.mqtt.penghitung, "waktuProses");
    env.app.mqtt.terbitkanVirtual(SESI, V1, objekTelemetri(0));
    env.app.mqtt.terbitkanVirtual(SESI, V1, objekTelemetri(1, { steps: 3, activity: "lompat" }));
    expect(env.app.mqtt.penghitung.ambil(SESI).pesanMasuk).toBe(2);
    expect(waktu).toHaveBeenCalledTimes(2);
  });

  it("metrik: loss_pct dan latensi tidak terpengaruh telemetri virtual, l1.devices menghitung virtual online", async () => {
    const env = await siapkan();
    tambahVirtual(env);
    env.app.mqtt.virtualOnline(SESI, [V1, V2]);
    env.app.mqtt.terbitkanVirtual(SESI, V1, objekTelemetri(0, { ts: AWAL - 8000 }));
    env.app.mqtt.terbitkanVirtual(SESI, V1, objekTelemetri(9)); // celah seq
    env.app.mqtt.terbitkanVirtual(SESI, V1, objekTelemetri(3)); // terlambat
    const terbit = vi.spyOn(env.app.mqtt, "terbitkan");
    env.app.mqtt.agregator.tick();
    const m = terbit.mock.calls.find((c) => c[0] === topikSesi(SESI, "metrik"))![1] as {
      l1: { devices: number };
      l2: { loss_pct: number; late: number };
      l4: { latency_ms_p50: number | null };
    };
    expect(m.l1.devices).toBe(2);
    expect(m.l2.loss_pct).toBe(0);
    expect(m.l2.late).toBe(0);
    expect(m.l4.latency_ms_p50).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 3.10 temuan S-1 (lead: Pilihan B): penolakan CONNECT harus datang dari SERVER (CONNACK galat +
// soket ditutup), bukan karena klien menyerah. Dulu preConnect menjawab false dan Aedes membiarkan
// soket menggantung tanpa CONNACK; tes lama lulus hanya karena helper klien menyerah setelah 3 dtk.

describe("QA 3.10: server sendiri menutup soket untuk CONNECT yang ditolak", () => {
  /** Kirim satu paket CONNECT mentah, lalu catat apakah server membalas CONNACK / menutup soket. */
  async function kirimConnectMentah(env: Lingkungan, ip: string, o: Record<string, unknown>) {
    const { generate } = await import("mqtt-packet");
    const w = bukaMentah(env, ip);
    const hasil = { connack: null as number | null, tertutupOlehServer: false };
    let terima = Buffer.alloc(0);
    w.on("message", (data: Buffer) => {
      // Aedes menulis CONNACK per bagian; kumpulkan dulu. CONNACK = 0x20 0x02 <flag> <kode>
      terima = Buffer.concat([terima, Buffer.from(data)]);
      if (terima[0] === 0x20 && terima.length >= 4) hasil.connack = terima[3] ?? null;
    });
    w.on("close", () => {
      hasil.tertutupOlehServer = true;
    });
    await new Promise<void>((s) => w.once("open", () => s()));
    w.send(
      generate({
        cmd: "connect",
        protocolId: "MQTT",
        protocolVersion: 4,
        clean: true,
        clientId: A,
        username: A,
        password: Buffer.from(tokenPerangkat[A]!),
        keepalive: 30,
        ...o,
      }),
    );
    await tunggu(700);
    return hasil;
  }

  it("kontrol: token salah dijawab CONNACK 5 dan soket ditutup server", async () => {
    const env = await siapkan({ batasWaktuConnectMs: 300 });
    const h = await kirimConnectMentah(env, "198.51.100.10", { password: Buffer.from("f".repeat(64)) });
    expect(h.connack).toBe(5);
    expect(h.tertutupOlehServer).toBe(true);
  });

  // Kode CONNACK: 6 dari Aedes sendiri (keepalive 0 atau > keepaliveLimit 120), 2 = clientId ≠
  // username (identifier rejected), 5 = bentuk lain yang ditolak cekConnect (not authorized).
  it.each([
    ["clean session false", { clean: false }, 5],
    ["keepalive 0", { keepalive: 0 }, 6],
    ["keepalive 9", { keepalive: 9 }, 5],
    ["keepalive 121", { keepalive: 121 }, 6],
    ["clientId beda dari username", { clientId: "lain0001" }, 2],
    ["Last Will ke topik perangkat lain", { will: { topic: topikStatus(B), payload: Buffer.from(STATUS_OFFLINE), qos: 0, retain: false } }, 5],
  ] as const)("CONNECT %s: server membalas CONNACK galat lalu menutup soket", async (_nama, o, kode) => {
    const env = await siapkan({ batasWaktuConnectMs: 300 });
    const h = await kirimConnectMentah(env, "198.51.100.11", o);
    expect(h.connack).toBe(kode);
    expect(h.tertutupOlehServer).toBe(true);
    expect(env.app.mqtt.jumlahKlien).toBe(0);
    expect(env.app.mqtt.jumlahBelumLogin).toBe(0);
    expect(env.app.mqtt.jumlahSoket).toBe(0);
  });

  it("CONNECT cacat dengan token SAH tidak menggusur koneksi lama ber-ID sama (cek bentuk sebelum token)", async () => {
    const env = await siapkan();
    const lama = await sambungSah(env, A);
    const h = await kirimConnectMentah(env, "198.51.100.12", { keepalive: 9 });
    expect(h.connack).toBe(5);
    expect(lama.tertutup()).toBe(false);
    expect(lama.c.connected).toBe(true);
    expect(env.repo.ambilPerangkat(A)!.status).toBe("online");
  });

  it("CONNECT cacat tidak menulis peristiwa tolak_auth (bukan percobaan token)", async () => {
    const env = await siapkan({ batasWaktuConnectMs: 300 });
    await kirimConnectMentah(env, "198.51.100.13", { clean: false });
    expect(peristiwa(env.repo, "tolak_auth")).toEqual([]);
  });

  it.each([
    ["keepalive 9 + token salah", { keepalive: 9, password: Buffer.from("f".repeat(64)) }, 5],
    ["clientId beda + token salah", { clientId: "lain0001", password: Buffer.from("f".repeat(64)) }, 2],
  ] as const)("CONNECT cacat + %s: dijawab alasan bentuk dan tidak dicatat sebagai tolak_auth", async (_nama, o, kode) => {
    const env = await siapkan({ batasWaktuConnectMs: 300 });
    const h = await kirimConnectMentah(env, "198.51.100.14", o);
    expect(h.connack).toBe(kode);
    expect(h.tertutupOlehServer).toBe(true);
    expect(peristiwa(env.repo, "tolak_auth")).toEqual([]);
  });

  it.each([
    ["clean session false", { clean: false }, 5],
    ["keepalive 9", { keepalive: 9 }, 5],
    ["clientId beda dari username", { clientId: "lain0001" }, 2],
  ] as const)("monitor dengan token sah tetapi CONNECT cacat (%s): ditolak server dan soket ditutup", async (_nama, o, kode) => {
    const env = await siapkan({ batasWaktuConnectMs: 300 });
    const t = await tokenMonitor(env);
    const h = await kirimConnectMentah(env, "198.51.100.15", {
      clientId: t.monitor_id,
      username: t.monitor_id,
      password: Buffer.from(t.token),
      ...o,
    });
    expect(h.connack).toBe(kode);
    expect(h.tertutupOlehServer).toBe(true);
    expect(env.app.mqtt.jumlahKlien).toBe(0);
    expect(env.app.mqtt.jumlahBelumLogin).toBe(0);
    expect(env.app.mqtt.jumlahSoket).toBe(0);
  });

  it("CONNECT cacat yang membawa Last Will sah ke topiknya sendiri tidak menerbitkan Will dan tidak mengubah status", async () => {
    const env = await siapkan({ batasWaktuConnectMs: 300 });
    const t = await tokenMonitor(env);
    const mon = await sambungSah(env, t.monitor_id, { password: t.token });
    expect(await langganan(mon, `kelas/${SESI}/#`, 0)).toBe(0);
    const sebelum = env.repo.ambilPerangkat(A)!.status;
    const h = await kirimConnectMentah(env, "198.51.100.16", {
      clean: false,
      will: { topic: topikStatus(A), payload: Buffer.from(STATUS_OFFLINE), qos: 0, retain: false },
    });
    expect(h.connack).toBe(5);
    await tunggu(300);
    expect(mon.pesan.filter((m) => m.topic === topikStatus(A))).toEqual([]);
    expect(env.repo.ambilPerangkat(A)!.status).toBe(sebelum);
    expect(await adaRetained(env, topikStatus(A))).toBe(false);
  });

  it("CONNECT kedua yang cacat di soket yang sudah tersambung: soket diputus server dan klien terdaftar bersih", async () => {
    const { generate } = await import("mqtt-packet");
    const env = await siapkan();
    const w = bukaMentah(env, "198.51.100.17");
    let terima = Buffer.alloc(0);
    let tutup = false;
    w.on("message", (d: Buffer) => {
      terima = Buffer.concat([terima, Buffer.from(d)]);
    });
    w.on("close", () => {
      tutup = true;
    });
    await new Promise<void>((s) => w.once("open", () => s()));
    const paket = (o: Record<string, unknown>) =>
      generate({
        cmd: "connect",
        protocolId: "MQTT",
        protocolVersion: 4,
        clean: true,
        clientId: A,
        username: A,
        password: Buffer.from(tokenPerangkat[A]!),
        keepalive: 30,
        ...o,
      });
    w.send(paket({}));
    await vi_waitFor(() => terima.length >= 4);
    expect(terima[3]).toBe(0);
    await vi_waitFor(() => env.app.mqtt.jumlahKlien === 1);
    w.send(paket({ keepalive: 9 }));
    await vi_waitFor(() => tutup);
    await vi_waitFor(() => env.app.mqtt.jumlahKlien === 0);
    expect(env.app.mqtt.jumlahSoket).toBe(0);
    expect(env.app.mqtt.jumlahBelumLogin).toBe(0);
  });
});

describe("QA 3.10: perangkat virtual sesudah server restart (SIMPAN_VIRTUAL=1, temuan T2)", () => {
  const V1 = "virt0001";

  it("virtual yang dipulihkan dari DB tetap diperlakukan sebagai virtual: sesi berakhir tidak menulis baris peristiwa per perangkat", async () => {
    const env = await siapkan({
      simpanVirtual: true,
      sebelumListen: (repo) => {
        // Keadaan "sebelum restart": satu virtual yang sudah punya jendela tersimpan di DB.
        repo.tambahVirtual(SESI, [V1], "virtual", AWAL);
        repo.sisipkanBanyakJendela([
          {
            sesi_id: SESI, perangkat_id: V1, seq: 0, ts_perangkat: AWAL, diterima_pada: AWAL,
            aktivitas: "jalan", keyakinan: 0.9, langkah: 5, lompatan: 0, mag_rata: 9.8, mag_std: 1,
            frek_dominan: 1.8, puncak_g: 1.5, min_g: 0.5, baterai: 0.8, bytes_mentah: 4800,
            bytes_terkirim: 300, latensi_ms: 10,
          },
        ]);
      },
    });
    expect(env.app.mqtt.virtualOnline(SESI, [V1])).toBe(1);
    expect(env.repo.hitungOnline(SESI, "virtual")).toBe(1);
    const call = await dosen(env);
    expect((await call("POST", `/api/dosen/sesi/${SESI}/akhiri`)).statusCode).toBe(200);
    const baris = env.repo.peristiwaTerbaru(SESI, 100).filter((e) => e.perangkat_id === V1);
    expect(baris).toEqual([]); // harapan: tanpa baris peristiwa per perangkat virtual (review 3.9b, temuan 1)
  });
});

// ---------------------------------------------------------------------------
// 3.10 temuan S-2 (C13): level baterai tidak pernah sampai ke proyektor; DB menyimpan 0,1.

describe("3.10 S-2: baterai tidak diteruskan ke proyektor", () => {
  const monitorSesi = async (env: Lingkungan) => {
    const t = await tokenMonitor(env);
    const mon = await sambungSah(env, t.monitor_id, { password: t.token });
    expect(await langganan(mon, `kelas/${SESI}/#`, 0)).toBe(0);
    return mon;
  };

  it("telemetri HP sampai di monitor dengan battery null, kolom lain utuh, tetap lolos skemaTelemetri", async () => {
    const env = await siapkan();
    const mon = await monitorSesi(env);
    const hp = await sambungSah(env, A);
    const isi = objekTelemetri(0, { activity: "jalan", steps: 3, battery: 0.37 });
    hp.c.publish(topikTelemetri(A), JSON.stringify(isi), { qos: 0 });
    await vi_waitFor(() => mon.pesan.some((p) => p.topic === topikTelemetri(A)));
    const teks = mon.pesan.find((p) => p.topic === topikTelemetri(A))!.isi;
    expect(JSON.parse(teks)).toEqual({ ...isi, battery: null });
    expect(teks).not.toContain("0.37");
    expect(skemaTelemetri.safeParse(JSON.parse(teks)).success).toBe(true);
  });

  it("telemetri tanpa dukungan baterai (null) tetap diteruskan apa adanya", async () => {
    const env = await siapkan();
    const mon = await monitorSesi(env);
    const hp = await sambungSah(env, A);
    const isi = objekTelemetri(0, { battery: null });
    hp.c.publish(topikTelemetri(A), JSON.stringify(isi), { qos: 0 });
    await vi_waitFor(() => mon.pesan.some((p) => p.topic === topikTelemetri(A)));
    expect(JSON.parse(mon.pesan.find((p) => p.topic === topikTelemetri(A))!.isi)).toEqual(isi);
  });

  it("status HP (bukan telemetri) diteruskan tanpa diubah", async () => {
    const env = await siapkan();
    const mon = await monitorSesi(env);
    const hp = await sambungSah(env, A);
    const st = JSON.stringify({ v: 1, state: "latar", ts: AWAL });
    hp.c.publish(topikStatus(A), st, { qos: 1 });
    await vi_waitFor(() => mon.pesan.some((p) => p.topic === topikStatus(A) && p.isi.includes("latar")));
    expect(mon.pesan.find((p) => p.topic === topikStatus(A) && p.isi.includes("latar"))!.isi).toBe(st);
  });

  it("DB menyimpan baterai dibulatkan ke 0,1 walau klien mengirim nilai presisi", async () => {
    const env = await siapkan();
    const hp = await sambungSah(env, A);
    hp.c.publish(topikTelemetri(A), telemetriSah(0, { battery: 0.37 }), { qos: 0 });
    hp.c.publish(topikTelemetri(A), telemetriSah(1, { battery: null }), { qos: 0 });
    await vi_waitFor(() => env.app.mqtt.ingest.ambilKeadaan(A)?.seqMaks === 1);
    env.app.mqtt.ingest.flush();
    const b = env.db.prepare("SELECT seq, baterai FROM jendela_aktivitas WHERE perangkat_id = ? ORDER BY seq").all(A);
    expect(b).toEqual([
      { seq: 0, baterai: 0.4 },
      { seq: 1, baterai: null },
    ]);
  });

  it("hitungan byte masuk dan bytes_terkirim di DB memakai ukuran ASLI dari HP, bukan salinan", async () => {
    const env = await siapkan();
    const hp = await sambungSah(env, A);
    const isi = telemetriSah(0, { battery: 0.3712345678 });
    hp.c.publish(topikTelemetri(A), isi, { qos: 0 });
    await vi_waitFor(() => env.app.mqtt.ingest.ambilKeadaan(A)?.seqMaks === 0);
    env.app.mqtt.ingest.flush();
    expect(env.app.mqtt.penghitung.ambil(SESI).byteMasuk).toBe(Buffer.byteLength(isi));
    const b = env.db.prepare("SELECT bytes_terkirim FROM jendela_aktivitas WHERE perangkat_id = ?").get(A);
    expect(b).toEqual({ bytes_terkirim: Buffer.byteLength(isi) });
  });

  it("authorizeForward (jalur HP): Buffer ASLI dari HP tidak pernah diteruskan, hanya salinan tanpa baterai", async () => {
    const env = await siapkan();
    const mon = await monitorSesi(env);
    const hp = await sambungSah(env, A);
    const spy = vi.spyOn(env.app.mqtt.ingest, "terima");
    const terbit = vi.spyOn(env.app.mqtt.aedes, "publish");
    hp.c.publish(topikTelemetri(A), telemetriSah(0, { battery: 0.6 }), { qos: 0 });
    await vi_waitFor(() => mon.pesan.some((p) => p.topic === topikTelemetri(A)));
    const asli = spy.mock.calls[0]![2] as Buffer; // Buffer persis seperti yang diterima broker dari HP
    expect(JSON.parse(asli.toString()).battery).toBe(0.6);
    const aedes = env.app.mqtt.aedes;
    const klien = (aedes as unknown as { clients: Record<string, Parameters<NonNullable<typeof aedes.authorizeForward>>[0]> }).clients;
    const teruskan = aedes.authorizeForward!.bind(aedes);
    const paket = (payload: Buffer) =>
      ({ cmd: "publish", topic: topikTelemetri(A), payload, qos: 0, retain: false, dup: false }) as Parameters<
        NonNullable<typeof aedes.authorizeForward>
      >[1];
    const mId = Object.keys(klien).find((id) => id !== A)!;
    expect(teruskan(klien[mId]!, paket(asli))).toBeNull();
    const diterbitkan = terbit.mock.calls.map(([p]) => p).filter((p) => p.topic === topikTelemetri(A));
    for (const p of diterbitkan) expect(JSON.parse((p.payload as Buffer).toString()).battery).toBeNull();
  });

  it("kunci battery ganda di JSON: monitor hanya menerima satu battery null", async () => {
    const env = await siapkan();
    const mon = await monitorSesi(env);
    const hp = await sambungSah(env, A);
    const isi = telemetriSah(0, { battery: 0.777 }).replace('"battery":0.777', '"battery":0.777,"battery":0.888');
    expect(isi.match(/battery/g)).toHaveLength(2);
    hp.c.publish(topikTelemetri(A), isi, { qos: 0 });
    await vi_waitFor(() => mon.pesan.some((p) => p.topic === topikTelemetri(A)));
    const teks = mon.pesan.find((p) => p.topic === topikTelemetri(A))!.isi;
    expect(teks.match(/battery/g)).toHaveLength(1);
    expect(teks).toContain('"battery":null');
    expect(teks).not.toMatch(/0[.](777|888)/);
  });

  it("kunci __proto__ atau kunci asing di telemetri ditolak skema, tidak sampai ke monitor", async () => {
    const env = await siapkan();
    const mon = await monitorSesi(env);
    const hp = await sambungSah(env, A);
    hp.c.publish(topikTelemetri(A), telemetriSah(0).replace("{", '{"__proto__":{"battery":0.5},'), { qos: 0 });
    hp.c.publish(topikTelemetri(A), telemetriSah(1, { bat: 0.5 }), { qos: 0 });
    hp.c.publish(topikTelemetri(A), telemetriSah(2), { qos: 0 }); // penanda
    await vi_waitFor(() => mon.pesan.some((p) => p.topic === topikTelemetri(A)));
    const tel = mon.pesan.filter((p) => p.topic === topikTelemetri(A));
    expect(tel).toHaveLength(1);
    expect(JSON.parse(tel[0]!.isi).seq).toBe(2);
  });

  it("Last Will ke topik telemetri sendiri ditolak saat connect (Will hanya boleh ke status)", async () => {
    const env = await siapkan();
    const k = await sambung(env, {
      clientId: A,
      will: { topic: topikTelemetri(A), payload: telemetriSah(0, { battery: 0.5 }), qos: 0, retain: false },
    });
    expect(k.berhasil).toBe(false);
  });

  it("monitor yang bergabung belakangan tidak menerima telemetri lama (tidak ada retained)", async () => {
    const env = await siapkan();
    const hp = await sambungSah(env, A);
    const mon1 = await monitorSesi(env);
    hp.c.publish(topikTelemetri(A), telemetriSah(0, { battery: 0.55 }), { qos: 0 });
    await vi_waitFor(() => mon1.pesan.some((p) => p.topic === topikTelemetri(A)));
    const mon2 = await monitorSesi(env);
    hp.c.publish(topikStatus(A), JSON.stringify({ v: 1, state: "latar", ts: AWAL }), { qos: 1 }); // penanda
    await vi_waitFor(() => mon2.pesan.some((p) => p.topic === topikStatus(A)));
    expect(mon2.pesan.filter((p) => p.topic === topikTelemetri(A))).toHaveLength(0);
    expect(mon2.pesan.some((p) => p.isi.includes("0.55"))).toBe(false);
  });

  it("telemetriUntukPelanggan: hanya objek JSON; selain itu null (tidak diteruskan)", () => {
    expect(JSON.parse(telemetriUntukPelanggan(Buffer.from('{"a":1,"battery":0.5}'))!.toString())).toEqual({ a: 1, battery: null });
    expect(telemetriUntukPelanggan(Buffer.from("[1]"))).toBeNull();
    expect(telemetriUntukPelanggan(Buffer.from("null"))).toBeNull();
    expect(telemetriUntukPelanggan(Buffer.from("{rusak"))).toBeNull();
  });
});

describe("3.10 S-3: batas waktu permintaan HTTP", () => {
  it("server HTTP memakai requestTimeout 30 dtk", async () => {
    const env = await siapkan();
    expect(env.app.server.requestTimeout).toBe(30_000);
  });
});
