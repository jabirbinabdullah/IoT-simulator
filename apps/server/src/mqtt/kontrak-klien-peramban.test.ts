/**
 * Klien HP dengan bundel mqtt.js PERAMBAN terhadap broker asli. Perlu file tersendiri: transport
 * peramban menggabungkan publish dalam satu putaran menjadi satu pesan WebSocket, sedangkan
 * transport Node tidak, sehingga batas 4 KB server hanya terlampaui di peramban (temuan 5.3).
 */
import type { FastifyInstance } from "fastify";
import type { Telemetri } from "@iot/shared";
import type { Client } from "aedes";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { buatKlien, type Klien, type OpsiKlien } from "../../../web/src/klien/klien-mqtt.js";
import { bangunAplikasi } from "../aplikasi.js";
import { bukaBasisData } from "../db/basisdata.js";
import { buatRepositori } from "../db/repositori.js";
import { buatToken, hashToken } from "../keamanan/token.js";
import { bacaKonfigurasi } from "../konfigurasi.js";

const SESI = "sesi0001";
const HP = "perang01";
let app: FastifyInstance;
let klien: Klien | undefined;
let sambungPeramban: NonNullable<OpsiKlien["sambung"]>;

beforeAll(async () => {
  // Membuat mqtt.js menganggap dirinya di peramban (dipakai WebSocket bawaan Node).
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("document", {});
  const jalur = "../../../../node_modules/mqtt/dist/mqtt.esm.js";
  const modul = (await import(jalur)) as { default: { connect: NonNullable<OpsiKlien["sambung"]> } };
  sambungPeramban = modul.default.connect;
});

afterAll(async () => {
  klien?.hentikan();
  await app?.close();
  vi.unstubAllGlobals();
});

describe("klien HP dengan transport peramban", () => {
  it("30 jendela antrean sampai semua sesudah sambung ulang", async () => {
    const repo = buatRepositori(bukaBasisData(":memory:"));
    app = bangunAplikasi({
      repo,
      konfigurasi: bacaKonfigurasi({ TEACHER_PASSWORD: "kata-sandi-dosen-kuat" }),
    });
    const token = buatToken();
    repo.buatSesi({ id: SESI, kode: "ABC234", judul: "Kelas", dibuat_pada: Date.now() });
    repo.tambahPerangkat({
      id: HP,
      sesi_id: SESI,
      nama_panggilan: "Rina",
      jenis: "hp",
      platform: "android",
      token_hash: hashToken(token),
      bergabung_pada: Date.now(),
    });
    await app.listen({ port: 0, host: "127.0.0.1" });
    app.mqtt.agregator.berhenti();
    const alamat = app.server.address();
    const port = typeof alamat === "object" && alamat ? alamat.port : 0;

    const koneksi: Client[] = [];
    const urutan: number[] = [];
    app.mqtt.aedes.on("clientReady", (c) => koneksi.push(c));
    app.mqtt.aedes.on("publish", (p, c) => {
      if (c && p.topic.endsWith("/telemetri")) urutan.push(JSON.parse(p.payload.toString()).seq);
    });
    const keadaan: string[] = [];
    klien = buatKlien({
      url: `ws://127.0.0.1:${port}/mqtt`,
      sesiId: SESI,
      deviceId: HP,
      token,
      selisihJamMs: 0,
      acak: () => 0.3,
      sambung: sambungPeramban,
      pada: { keadaan: (k) => keadaan.push(k), selesai: () => {}, pesan: () => {} },
    });
    const OPSI = { timeout: 10_000, interval: 20 };
    await vi.waitFor(() => expect(keadaan.at(-1)).toBe("terhubung"), OPSI);
    koneksi[0]!.close();
    await vi.waitFor(() => expect(keadaan.at(-1)).toBe("terputus"), OPSI);
    for (let seq = 0; seq < 30; seq++) {
      const t: Telemetri = {
        v: 1,
        seq,
        ts: Date.now(),
        window_ms: 2000,
        n: 104,
        activity: "jalan",
        confidence: 0.8234567891,
        steps: 4,
        jumps: 0,
        mag_mean: 10.412345678901,
        mag_std: 1.934567890123,
        dom_freq_hz: 1.843456789012,
        peak_g: 1.423456789012,
        min_g: 0.713456789012,
        battery: 0.7,
        bytes_raw: 4992,
      };
      klien.kirimTelemetri(t);
    }
    await vi.waitFor(() => expect(urutan).toEqual(Array.from({ length: 30 }, (_, i) => i)), OPSI);
  });
});
