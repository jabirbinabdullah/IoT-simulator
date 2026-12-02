/**
 * Merakit aplikasi Fastify (L3). Dipisah dari main.ts supaya tes bisa membuat
 * aplikasi tanpa membuka port (memakai app.inject()).
 */
import cookie from "@fastify/cookie";
import Fastify, {
  type FastifyError,
  type FastifyInstance,
  type FastifyServerOptions,
} from "fastify";
import type { Repositori } from "./db/repositori.js";
import type { Konfigurasi } from "./konfigurasi.js";
import { pagarRuteDosen, ruteDosen } from "./rute/dosen.js";
import { ruteInfo } from "./rute/info.js";
import { StatusJoin } from "./status-join.js";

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
  /** siaran "sesi_berakhir" ke HP; disambungkan ke MQTT di tugas 3.5 (bawaan: tidak melakukan apa-apa) */
  siaranSesiBerakhir?: (sesiId: string) => void;
  /** false = tanpa log (bawaan untuk tes) */
  logger?: FastifyServerOptions["logger"];
}

export function bangunAplikasi(opsi: OpsiAplikasi): FastifyInstance {
  const jam = opsi.jam ?? Date.now;
  const app = Fastify({
    bodyLimit: BATAS_BODY,
    logger: opsi.logger ?? false,
  });

  // Galat tak terduga (5xx) tidak boleh membocorkan detail internal ke klien.
  app.setErrorHandler((galat: FastifyError, req, balas) => {
    const kode = galat.statusCode ?? 500;
    if (kode >= 500) {
      req.log.error({ err: galat }, "galat server");
      return balas.status(500).send({ error: "kesalahan_server" });
    }
    return balas.status(kode).send({ error: galat.code ?? "permintaan_tidak_valid" });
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

  ruteDosen(app, {
    repo: opsi.repo,
    kataSandi: opsi.konfigurasi.kataSandiDosen,
    urlPublik: opsi.konfigurasi.urlPublik,
    port: opsi.konfigurasi.port,
    jam,
    statusJoin: opsi.statusJoin ?? new StatusJoin(),
    siaranSesiBerakhir: opsi.siaranSesiBerakhir ?? (() => {}),
  });

  return app;
}
