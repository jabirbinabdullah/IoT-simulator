/**
 * Tes tahap 5.4: sinyal sintetis → sumber devicemotion → pengendali → klien HP → broker asli.
 * Telemetri hasil pipeline HP harus diterima server tanpa penolakan, termasuk sesudah muat ulang.
 */
import type { FastifyInstance } from "fastify";
import mqtt from "mqtt";
import { AKTIVITAS_SINTETIS, buatSinyal } from "@iot/shared";
import { afterAll, describe, expect, it, vi } from "vitest";
import { buatKlien, type Klien } from "../../../web/src/klien/klien-mqtt.js";
import { buatPengendali, type Pengendali } from "../../../web/src/sensor/pengendali.js";
import { sumberGerak } from "../../../web/src/sensor/sumber.js";
import { bangunAplikasi } from "../aplikasi.js";
import { bukaBasisData } from "../db/basisdata.js";
import { buatRepositori } from "../db/repositori.js";
import { buatToken, hashToken } from "../keamanan/token.js";
import { bacaKonfigurasi } from "../konfigurasi.js";

const SESI = "sesi0001";
const HP = "perang01";
const OPSI_WAIT = { timeout: 5000, interval: 20 };

let app: FastifyInstance | undefined;
const berjalan: (Klien | Pengendali)[] = [];

afterAll(async () => {
  for (const x of berjalan) x.hentikan();
  await app?.close();
});

describe("sensor HP ↔ broker asli", () => {
  it("telemetri sinyal sintetis diterima semua, juga sesudah muat ulang", async () => {
    const db = bukaBasisData(":memory:");
    const repo = buatRepositori(db);
    app = bangunAplikasi({ repo, konfigurasi: bacaKonfigurasi({ TEACHER_PASSWORD: "kata-sandi-dosen-kuat" }) });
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

    const tersimpan = () => {
      app!.mqtt.ingest.flush();
      return db.prepare("SELECT seq, aktivitas FROM jendela_aktivitas ORDER BY id").all() as { seq: number; aktivitas: string }[];
    };
    const tolakan = () => db.prepare("SELECT jenis, detail FROM peristiwa WHERE jenis LIKE 'tolak%'").all();

    /** Satu "halaman dimuat": klien dan pengendali baru, sensor diketuk, lalu semua sinyal. */
    async function satuHalaman(): Promise<number> {
      const keadaan: string[] = [];
      const klien = buatKlien({
        url: `ws://127.0.0.1:${port}/mqtt`,
        sesiId: SESI,
        deviceId: HP,
        token,
        selisihJamMs: 0,
        sambung: mqtt.connect,
        pada: { keadaan: (k) => keadaan.push(k), selesai: () => {}, pesan: () => {} },
      });
      const sensor = new EventTarget();
      let jumlah = 0;
      const pengendali = buatPengendali({
        // jam halaman 0 = jam HP "sekarang − 40 dtk", supaya semua sampel ada di masa lalu yang dekat
        sumber: sumberGerak(sensor, { epoch: () => Date.now() - 40_000, halaman: () => 0 }),
        klien,
        halaman: { tersembunyi: () => false, pantau: () => () => {} },
        pada: { keadaan: () => {}, hasil: () => jumlah++ },
      });
      berjalan.push(pengendali, klien);
      await vi.waitFor(() => expect(keadaan.at(-1)).toBe("terhubung"), OPSI_WAIT);
      await pengendali.nyalakan(Promise.resolve("diberikan"));

      const sinyal = AKTIVITAS_SINTETIS.flatMap((aktivitas, i) => buatSinyal({ aktivitas, durasi_ms: 6000, t0: i * 6000 }).sampel);
      for (const s of sinyal) {
        const e = new Event("devicemotion");
        Object.defineProperty(e, "timeStamp", { value: s.t });
        Object.defineProperty(e, "accelerationIncludingGravity", { value: s });
        sensor.dispatchEvent(e);
      }
      await vi.waitFor(() => expect(repo.ambilPerangkat(HP)?.status).toBe("online"), OPSI_WAIT);
      await vi.waitFor(() => expect(app!.mqtt.ingest.ambilKeadaan(HP)?.seqMaks).toBe(jumlah - 1), OPSI_WAIT);
      pengendali.hentikan();
      klien.hentikan();
      await vi.waitFor(() => expect(repo.ambilPerangkat(HP)?.status).toBe("offline"), OPSI_WAIT);
      return jumlah;
    }

    const pertama = await satuHalaman();
    expect(pertama).toBe(14);
    expect(tersimpan().map((b) => b.seq)).toEqual(Array.from({ length: pertama }, (_, i) => i));
    expect(new Set(tersimpan().map((b) => b.aktivitas))).toEqual(
      new Set(["diam", "jalan", "lari", "lompat", "tidak_diketahui"]),
    );

    // Muat ulang: seq mulai dari 0 lagi di koneksi baru (aturan K4).
    const kedua = await satuHalaman();
    expect(tersimpan()).toHaveLength(pertama + kedua);
    expect(tolakan()).toEqual([]);
  });
});
