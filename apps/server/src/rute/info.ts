/**
 * GET /api/info — info publik: judul sesi aktif, URL publik, dan jam server.
 * Jam server dipakai HP untuk menghitung selisih jamnya sendiri (B10).
 */
import type { FastifyInstance } from "fastify";
import type { InfoJawaban } from "@iot/shared";

export interface OpsiRuteInfo {
  urlPublik: string | null;
  jam: () => number;
  /** judul sesi yang sedang aktif, atau null (diisi dari database mulai tugas 3.1) */
  judulSesiAktif: () => string | null;
}

export function ruteInfo(app: FastifyInstance, opsi: OpsiRuteInfo): void {
  app.get("/api/info", async (_req, balas): Promise<InfoJawaban> => {
    // jam server selalu berubah, jadi jangan disimpan di cache peramban/proxy
    balas.header("Cache-Control", "no-store");
    return {
      session_title: opsi.judulSesiAktif(),
      public_url: opsi.urlPublik,
      server_time: opsi.jam(),
    };
  });
}
