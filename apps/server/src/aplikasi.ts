/**
 * Merakit aplikasi Fastify (L3). Dipisah dari main.ts supaya tes bisa membuat
 * aplikasi tanpa membuka port (memakai app.inject()).
 */
import cookie from "@fastify/cookie";
import Fastify, {
  type FastifyError,
  type FastifyInstance,
  type FastifyReply,
  type FastifyServerOptions,
} from "fastify";
import type { Repositori } from "./db/repositori.js";
import { DaftarTokenMonitor } from "./keamanan/token-monitor.js";
import { LayananMqtt } from "./mqtt/broker.js";

declare module "fastify" {
  interface FastifyInstance {
    /** broker MQTT (tugas 3.5) */
    mqtt: LayananMqtt;
  }
}
import type { Konfigurasi } from "./konfigurasi.js";
import { pagarRuteDosen, ruteDosen } from "./rute/dosen.js";
import { ruteInfo } from "./rute/info.js";
import { ruteJoin } from "./rute/join.js";
import { ruteWeb } from "./rute/web.js";
import { StatusJoin } from "./status-join.js";
import { PenggerakVirtual } from "./virtual/penggerak.js";

/** Batas ukuran body HTTP (B9). Body REST terbesar (perintah/tantangan) jauh di bawah ini. */
export const BATAS_BODY = 4 * 1024;

/**
 * Logger: jalur yang bisa memuat rahasia disensor (B2). Fastify bawaan tidak mencatat
 * header maupun body, tetapi sensor ini menjaga kalau suatu saat ada yang menambahkannya.
 */
export const OPSI_LOGGER = {
  level: "info",
  redact: {
    paths: [
      "req.headers.cookie",
      "req.headers.authorization",
      'res.headers["set-cookie"]',
      "*.token",
      "*.password",
      "*.cookie",
    ],
    censor: "[disembunyikan]",
  },
};

export interface OpsiAplikasi {
  konfigurasi: Konfigurasi;
  /** akses database (tes memakai database ":memory:") */
  repo: Repositori;
  /** sumber waktu (ms epoch); bisa diganti di tes */
  jam?: () => number;
  /** status kunci join per sesi (bawaan: baru, kosong) */
  statusJoin?: StatusJoin;
  /**
   * Dipanggil tambahan saat sesi berakhir/dihapus (untuk tes). Siaran "sesi_berakhir" lewat
   * MQTT dan pemutusan klien selalu dikerjakan oleh LayananMqtt (tugas 3.5).
   */
  siaranSesiBerakhir?: (sesiId: string) => void;
  /** jeda sebelum klien MQTT diputus (bawaan JEDA_PUTUS_MS); tes memakai nilai kecil */
  jedaPutusMs?: number;
  /** batas waktu menyelesaikan CONNECT MQTT (bawaan 10 dtk); tes memakai nilai kecil */
  batasWaktuConnectMs?: number;
  /** batas koneksi WebSocket MQTT sekaligus (bawaan MAKS_KONEKSI 300); tes memakai nilai kecil */
  maksKoneksiMqtt?: number;
  /**
   * true = perangkat virtual digerakkan oleh server (Fase 4). Bawaan false, supaya tes bisa
   * mengirim telemetri virtual sendiri; main.ts menyalakannya.
   */
  penggerakVirtual?: boolean;
  /** folder hasil build aplikasi HP (apps/web/dist); tanpa ini /hp tidak disajikan */
  folderWeb?: string;
  /** false = tanpa log (bawaan untuk tes) */
  logger?: FastifyServerOptions["logger"];
}

/** Kode galat proyek untuk galat 4xx bawaan Fastify (FST_*) atau tanpa kode (3.10, temuan T3). */
export function kodeGalatKlien(status: number): string {
  if (status === 413) return "payload_terlalu_besar";
  if (status === 415) return "tipe_tidak_didukung";
  if (status === 404) return "tidak_ditemukan";
  if (status === 405) return "metode_tidak_didukung";
  if (status === 408) return "waktu_habis";
  if (status === 429) return "terlalu_sering";
  return "permintaan_tidak_valid";
}

export function bangunAplikasi(opsi: OpsiAplikasi): FastifyInstance {
  const jam = opsi.jam ?? Date.now;
  const app = Fastify({
    bodyLimit: BATAS_BODY,
    logger: opsi.logger ?? false,
    // 3.10 (temuan S-3): batas waktu satu permintaan HTTP. Bawaan Fastify 0 (tanpa batas), jadi
    // klien yang mengirim body sangat lambat bisa menahan soket. Upgrade WebSocket MQTT tidak
    // terpengaruh (ditangani sebelum rute; koneksi MQTT dijaga keepalive).
    requestTimeout: 30_000,
    // Galat dari router (mis. URL dengan %xx rusak) tidak lewat setErrorHandler dan bawaannya
    // menggemakan URL di pesan galat. Jawab dengan kode saja (B2, review R-a).
    // Kode status mengikuti bawaan Fastify: parameter terlalu panjang 414, constraint async 500.
    frameworkErrors: (galat, req, balas) => {
      const b = balas as FastifyReply;
      if (galat.code === "FST_ERR_ASYNC_CONSTRAINT") {
        req.log.error({ err: galat }, "galat constraint rute");
        return void b.status(500).send({ error: "kesalahan_server" });
      }
      const kode = galat.code === "FST_ERR_MAX_PARAM_LENGTH" ? 414 : 400;
      return void b.status(kode).send({ error: "permintaan_tidak_valid" });
    },
  });

  // Galat tak terduga (5xx) tidak boleh membocorkan detail internal ke klien.
  app.setErrorHandler((galat: FastifyError, req, balas) => {
    const kode = galat.statusCode ?? 500;
    if (kode >= 500) {
      req.log.error({ err: galat }, "galat server");
      return balas.status(500).send({ error: "kesalahan_server" });
    }
    // 3.10 (temuan T3): kode bawaan Fastify (FST_*, berbahasa Inggris) tidak dikirim ke klien;
    // klien hanya melihat kode galat proyek (docs/skema-pesan.md §7). Galat yang dilempar rute
    // sendiri dengan kode proyek tetap diteruskan apa adanya.
    const kodeRute = galat.code && !galat.code.startsWith("FST_") ? galat.code : null;
    return balas.status(kode).send({ error: kodeRute ?? kodeGalatKlien(kode) });
  });
  app.setNotFoundHandler((_req, balas) => balas.status(404).send({ error: "tidak_ditemukan" }));

  // Pagar dipasang paling awal supaya memeriksa SEMUA rute (review 3.3 Q1).
  pagarRuteDosen(app);
  void app.register(cookie);

  ruteInfo(app, {
    urlPublik: opsi.konfigurasi.urlPublik,
    jam,
    judulSesiAktif: () => opsi.repo.sesiAktifTerbaru()?.judul ?? null,
  });

  if (opsi.folderWeb !== undefined) ruteWeb(app, opsi.folderWeb);

  // Broker MQTT (L2) di server yang sama, path /mqtt (tugas 3.5).
  const tokenMonitor = new DaftarTokenMonitor(jam);
  const mqtt = new LayananMqtt({
    repo: opsi.repo,
    jam,
    tokenMonitor,
    proxy: opsi.konfigurasi.proxy,
    simpanVirtual: opsi.konfigurasi.simpanVirtual,
    ...(opsi.jedaPutusMs !== undefined ? { jedaPutusMs: opsi.jedaPutusMs } : {}),
    ...(opsi.batasWaktuConnectMs !== undefined ? { batasWaktuConnectMs: opsi.batasWaktuConnectMs } : {}),
    ...(opsi.maksKoneksiMqtt !== undefined ? { maksKoneksi: opsi.maksKoneksiMqtt } : {}),
  });
  const penggerak = opsi.penggerakVirtual
    ? new PenggerakVirtual({
        jam,
        repo: opsi.repo,
        mqtt,
        padaGalat: (galat, pesan) => app.log.error({ err: galat }, pesan),
      })
    : null;
  // Urutan hook penting: penggerak berhenti SEBELUM broker ditutup, dan mulai SESUDAH broker
  // menyala (yang meng-offline-kan sisa status lama).
  if (penggerak) app.addHook("preClose", async () => penggerak.berhenti());
  mqtt.pasang(app);
  if (penggerak) app.addHook("onReady", async () => penggerak.mulai());
  app.decorate("mqtt", mqtt);

  // Satu StatusJoin dipakai bersama: dosen mengunci, rute join menolak (tugas 3.4).
  const statusJoin = opsi.statusJoin ?? new StatusJoin();
  ruteJoin(app, { repo: opsi.repo, jam, statusJoin, proxy: opsi.konfigurasi.proxy });

  ruteDosen(app, {
    repo: opsi.repo,
    kataSandi: opsi.konfigurasi.kataSandiDosen,
    urlPublik: opsi.konfigurasi.urlPublik,
    port: opsi.konfigurasi.port,
    proxy: opsi.konfigurasi.proxy,
    jam,
    statusJoin,
    mqtt,
    tokenMonitor,
    siaranSesiBerakhir: (sesiId) => {
      mqtt.sesiBerakhir(sesiId);
      opsi.siaranSesiBerakhir?.(sesiId);
    },
  });

  return app;
}
