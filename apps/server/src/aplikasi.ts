/**
 * Merakit aplikasi Fastify (L3). Dipisah dari main.ts supaya tes bisa membuat
 * aplikasi tanpa membuka port (memakai app.inject()).
 */
import Fastify, {
  type FastifyError,
  type FastifyInstance,
  type FastifyServerOptions,
} from "fastify";
import type { Repositori } from "./db/repositori.js";
import type { Konfigurasi } from "./konfigurasi.js";
import { ruteInfo } from "./rute/info.js";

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

  ruteInfo(app, {
    urlPublik: opsi.konfigurasi.urlPublik,
    jam,
    judulSesiAktif: () => opsi.repo.sesiAktifTerbaru()?.judul ?? null,
  });

  return app;
}
