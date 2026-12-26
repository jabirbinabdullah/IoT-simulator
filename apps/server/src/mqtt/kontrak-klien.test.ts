/**
 * Tes tahap 5.3: klien MQTT aplikasi HP terhadap broker asli (port acak, WebSocket sungguhan).
 */
import type { FastifyInstance } from "fastify";
import mqtt, { type IClientOptions } from "mqtt";
import { topikPerangkat, topikSesi, type Telemetri } from "@iot/shared";
import type { Client } from "aedes";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buatKlien, type Klien, type OpsiKlien } from "../../../web/src/klien/klien-mqtt.js";
import { bangunAplikasi } from "../aplikasi.js";
import { bukaBasisData } from "../db/basisdata.js";
import { buatRepositori } from "../db/repositori.js";
import { buatToken, hashToken } from "../keamanan/token.js";
import { bacaKonfigurasi } from "../konfigurasi.js";

const AWAL = 1_764_480_000_000;
const SESI = "sesi0001";
const HP = "perang01";
const OPSI_WAIT = { timeout: 5000, interval: 20 };

let app: FastifyInstance | null = null;
let klien: Klien | null = null;

afterEach(async () => {
  klien?.hentikan();
  klien = null;
  await app?.close();
  app = null;
});

async function siapkan(ubah: Partial<OpsiKlien> = {}) {
  const mulai = Date.now();
  const jam = () => AWAL + (Date.now() - mulai);
  const repo = buatRepositori(bukaBasisData(":memory:"));
  app = bangunAplikasi({
    repo,
    konfigurasi: bacaKonfigurasi({ TEACHER_PASSWORD: "kata-sandi-dosen-kuat" }),
    jam,
    jedaPutusMs: 50,
  });
  const token = buatToken();
  repo.buatSesi({ id: SESI, kode: "ABC234", judul: "Kelas", dibuat_pada: AWAL });
  repo.tambahPerangkat({
    id: HP,
    sesi_id: SESI,
    nama_panggilan: "Rina",
    jenis: "hp",
    platform: "android",
    token_hash: hashToken(token),
    bergabung_pada: AWAL,
  });
  await app.listen({ port: 0, host: "127.0.0.1" });
  app.mqtt.agregator.berhenti();
  const alamat = app.server.address();
  const port = typeof alamat === "object" && alamat ? alamat.port : 0;

  /** koneksi di sisi server, untuk memutus paksa */
  const koneksi: Client[] = [];
  /** topik yang diterima server dari HP, berurutan */
  const masuk: { jenis: string; isi: Record<string, unknown> }[] = [];
  app.mqtt.aedes.on("clientReady", (c) => koneksi.push(c));
  app.mqtt.aedes.on("publish", (p, c) => {
    if (c) masuk.push({ jenis: p.topic.split("/").at(-1)!, isi: JSON.parse(p.payload.toString()) });
  });

  const keadaan: string[] = [];
  const selesai: string[] = [];
  const pesan: unknown[] = [];
  const opsiConnect: IClientOptions[] = [];
  const buat = () =>
    (klien = buatKlien({
      url: `ws://127.0.0.1:${port}/mqtt`,
      sesiId: SESI,
      deviceId: HP,
      token,
      selisihJamMs: 1234,
      jam,
      acak: () => 0.3,
      sambung: (url, opsi) => {
        opsiConnect.push(opsi);
        return mqtt.connect(url, opsi);
      },
      pada: {
        keadaan: (k) => keadaan.push(k),
        selesai: (a) => selesai.push(a),
        pesan: (p) => pesan.push(p),
      },
      ...ubah,
    }));
  const status = () => repo.ambilPerangkat(HP)?.status;
  const terhubung = (kali = 1) =>
    vi.waitFor(() => expect(keadaan.filter((k) => k === "terhubung")).toHaveLength(kali), OPSI_WAIT);
  /** status sudah sampai, jadi subscribe (dikirim sebelumnya) juga sudah diproses */
  const siap = async (kali = 1) => {
    await terhubung(kali);
    await vi.waitFor(() => expect(masuk.filter((m) => m.jenis === "status")).toHaveLength(kali), OPSI_WAIT);
  };
  return { repo, jam, buat, token, koneksi, masuk, keadaan, selesai, pesan, opsiConnect, status, siap, terhubung };
}

const telemetri = (seq: number, ts: number): Telemetri => ({
  v: 1,
  seq,
  ts,
  window_ms: 2000,
  n: 100,
  activity: "diam",
  confidence: 0.9,
  steps: 0,
  jumps: 0,
  mag_mean: 9.8,
  mag_std: 0.1,
  dom_freq_hz: 0,
  peak_g: 1.1,
  min_g: 0.9,
  battery: null,
  bytes_raw: 4800,
});

describe("klien MQTT ↔ broker asli", () => {
  it("tersambung dengan bentuk CONNECT yang diterima server, dan mengirim status latar", async () => {
    const t = await siapkan();
    t.buat();
    await t.siap();
    expect(t.opsiConnect[0]).toMatchObject({
      protocolVersion: 4,
      clean: true,
      clientId: HP,
      username: HP,
      password: t.token,
      keepalive: 30,
      reconnectPeriod: 0,
      queueQoSZero: false,
      resubscribe: false,
      timerVariant: "native",
      will: { topic: topikPerangkat(SESI, HP, "status"), qos: 1, retain: false },
    });
    // Log bawaan mqtt.js mencetak paket CONNECT beserta token bila localStorage.debug dinyalakan.
    expect(t.opsiConnect[0]?.log).toBeTypeOf("function");
    expect(t.masuk[0]?.isi).toMatchObject({ v: 1, state: "latar" });
    await vi.waitFor(() => expect(t.status()).toBe("latar"), OPSI_WAIT);
    expect(t.keadaan).toEqual(["menyambung", "terhubung"]);
    expect(t.selesai).toEqual([]);
  });

  it("aturKeadaan mengirim online beserta selisih jam", async () => {
    const t = await siapkan();
    const k = t.buat();
    await t.siap();
    k.aturKeadaan("online");
    await vi.waitFor(() => expect(t.status()).toBe("online"), OPSI_WAIT);
    expect(t.masuk.at(-1)?.isi).toMatchObject({ state: "online", clock_offset_ms: 1234 });
  });

  it("menyambung lagi; status dikirim dulu, lalu antrean dari yang tertua", async () => {
    const t = await siapkan();
    const k = t.buat();
    await t.siap();
    t.koneksi[0]!.close();
    await vi.waitFor(() => expect(t.keadaan.at(-1)).toBe("terputus"), OPSI_WAIT);
    t.masuk.length = 0;
    for (let seq = 0; seq < 32; seq++) k.kirimTelemetri(telemetri(seq, t.jam()));
    await vi.waitFor(() => expect(t.masuk.filter((m) => m.jenis === "telemetri")).toHaveLength(30), OPSI_WAIT);
    expect(t.masuk[0]?.jenis).toBe("status");
    expect(t.masuk.slice(1).map((m) => m.isi.seq)).toEqual(Array.from({ length: 30 }, (_, i) => i + 2));
    expect(app!.mqtt.ingest.ambilKeadaan(HP)?.seqMaks).toBe(31);
  });

  it("saat terhubung, telemetri langsung terkirim", async () => {
    const t = await siapkan();
    const k = t.buat();
    await t.siap();
    k.kirimTelemetri(telemetri(7, t.jam()));
    await vi.waitFor(() => expect(app!.mqtt.ingest.ambilKeadaan(HP)?.seqMaks).toBe(7), OPSI_WAIT);
  });

  it("menerima perintah dan siaran untuk dirinya", async () => {
    const t = await siapkan();
    t.buat();
    await t.siap();
    const nama = { v: 1, id: "c7f2k9", ts: AWAL, type: "nama_diganti", nickname: "Budi" };
    app!.mqtt.aedes.publish(
      { cmd: "publish", topic: topikPerangkat(SESI, HP, "perintah"), payload: Buffer.from(JSON.stringify(nama)), qos: 1, retain: false, dup: false },
      () => {},
    );
    await vi.waitFor(() => expect(t.pesan).toContainEqual({ jenis: "perintah", pesan: nama }), OPSI_WAIT);
    const umum = { v: 1, ts: AWAL, type: "pengumuman", text: "Halo" };
    app!.mqtt.aedes.publish(
      { cmd: "publish", topic: topikSesi(SESI, "siaran"), payload: Buffer.from(JSON.stringify(umum)), qos: 1, retain: false, dup: false },
      () => {},
    );
    await vi.waitFor(() => expect(t.pesan).toContainEqual({ jenis: "siaran", pesan: umum }), OPSI_WAIT);
  });

  it.each([
    ["dikeluarkan", (t: Awaited<ReturnType<typeof siapkan>>) => {
      t.repo.cabutPerangkat(HP, t.jam());
      app!.mqtt.keluarkanPerangkat(SESI, HP);
    }],
    ["sesi_berakhir", (t: Awaited<ReturnType<typeof siapkan>>) => {
      t.repo.akhiriSesi(SESI, t.jam());
      app!.mqtt.sesiBerakhir(SESI);
    }],
  ])("%s: berhenti permanen", async (alasan, lakukan) => {
    const t = await siapkan();
    t.buat();
    await t.siap();
    lakukan(t);
    await vi.waitFor(() => expect(t.selesai).toEqual([alasan]), OPSI_WAIT);
    await new Promise((s) => setTimeout(s, 700));
    expect(t.opsiConnect).toHaveLength(1);
    expect(t.selesai).toEqual([alasan]);
  });

  it("token dicabut saat terputus: CONNACK 5 → tidak berlaku, tanpa percobaan lagi", async () => {
    const t = await siapkan();
    t.buat();
    await t.siap();
    t.repo.cabutPerangkat(HP, t.jam());
    t.koneksi[0]!.close();
    await vi.waitFor(() => expect(t.selesai).toEqual(["tidak_berlaku"]), OPSI_WAIT);
    await new Promise((s) => setTimeout(s, 700));
    expect(t.opsiConnect).toHaveLength(2);
  });

  it("server tidak ada: terus mencoba dengan jeda, dan hentikan() menghentikannya", async () => {
    const t = await siapkan({ url: "ws://127.0.0.1:1/mqtt", acak: () => 0.05 });
    const k = t.buat();
    await vi.waitFor(() => expect(t.opsiConnect.length).toBeGreaterThanOrEqual(3), OPSI_WAIT);
    k.hentikan();
    const jumlah = t.opsiConnect.length;
    await new Promise((s) => setTimeout(s, 600));
    expect(t.opsiConnect).toHaveLength(jumlah);
    expect(t.selesai).toEqual([]);
  });
});
