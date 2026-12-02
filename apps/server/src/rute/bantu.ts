/**
 * Pembantu bersama untuk rute HTTP: validasi zod dan jawaban 429.
 * Jawaban galat selalu { error: "<kode>" } tanpa menggemakan isi masukan (B2).
 */
import type { FastifyReply } from "fastify";
import type { z } from "zod";
import type { HasilAmbil } from "../keamanan/pembatas-laju.js";

/** Detik untuk header Retry-After. tungguMs bisa Infinity (pembatas-laju.ts), jadi dibatasi. */
export function detikTunggu(h: HasilAmbil): string {
  return String(Number.isFinite(h.tungguMs) ? Math.max(1, Math.ceil(h.tungguMs / 1000)) : 3600);
}

export function tolakTerlaluSering(balas: FastifyReply, h: HasilAmbil) {
  return balas.status(429).header("Retry-After", detikTunggu(h)).send({ error: "terlalu_sering" });
}

/** Validasi zod; bila gagal kirim 400 berisi path field saja (tanpa nilai masukan, B2). */
export function parse<T extends z.ZodType>(
  skema: T,
  data: unknown,
  balas: FastifyReply,
): z.infer<T> | undefined {
  const hasil = skema.safeParse(data);
  if (hasil.success) return hasil.data;
  void balas.status(400).send({
    error: "permintaan_tidak_valid",
    fields: hasil.error.issues.map((i) => i.path.join(".") || "(body)"),
  });
  return undefined;
}
