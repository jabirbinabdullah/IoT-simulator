/**
 * Menyajikan hasil build aplikasi HP (apps/web/dist) di /hp (tugas 5.1).
 *
 * Semua berkas dibaca ke memori saat server menyala, lalu didaftarkan SATU RUTE PER BERKAS.
 * Tidak ada wildcard dan tidak ada path dari permintaan yang dipakai untuk membaca disk, jadi
 * berkas di luar hasil build tidak mungkin terambil. Sesudah build ulang, server perlu
 * dinyalakan ulang.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import type { FastifyInstance } from "fastify";

/**
 * CSP halaman HP (B6). Tanpa 'unsafe-inline' dan 'unsafe-eval'. connect-src 'self' mencakup
 * fetch dan WebSocket ke alamat yang sama (/api dan /mqtt).
 */
export const CSP_HP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self'",
  "connect-src 'self'",
  "manifest-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

/** Hanya jenis berkas ini yang disajikan; yang lain (mis. .map) diabaikan. */
const TIPE: Record<string, string> = {
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".webmanifest": "application/manifest+json",
};

/** Nama berkas tanpa karakter yang punya arti khusus bagi router (`:`, `*`) atau berawalan titik. */
const NAMA_AMAN = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/;

const PESAN_BELUM_DIBUILD =
  "Aplikasi HP belum dibangun. Jalankan `npm run build`, lalu nyalakan ulang server.";

function daftarBerkas(folder: string): string[] {
  if (!existsSync(folder)) return [];
  // isFile() bernilai false untuk tautan simbolis, jadi tautan ke luar folder tidak ikut.
  return readdirSync(folder, { withFileTypes: true })
    .filter((e) => e.isFile() && NAMA_AMAN.test(e.name) && extname(e.name) in TIPE)
    .map((e) => e.name);
}

export function ruteWeb(app: FastifyInstance, folder: string): void {
  const sajikan = (url: string, isi: Buffer, tipe: string, simpan: string) => {
    app.get(url, async (_req, balas) =>
      balas
        .header("Content-Type", tipe)
        .header("Cache-Control", simpan)
        .header("X-Content-Type-Options", "nosniff")
        .send(isi),
    );
  };

  const halaman = join(folder, "hp.html");
  const isiHalaman = existsSync(halaman) ? readFileSync(halaman) : null;
  if (!isiHalaman) app.log.warn(PESAN_BELUM_DIBUILD);

  app.get("/hp", async (_req, balas) => {
    balas.header("X-Content-Type-Options", "nosniff");
    if (!isiHalaman) {
      return balas.status(503).header("Content-Type", "text/plain; charset=utf-8").send(PESAN_BELUM_DIBUILD);
    }
    return balas
      .header("Content-Type", "text/html; charset=utf-8")
      .header("Cache-Control", "no-cache")
      .header("Content-Security-Policy", CSP_HP)
      .header("Referrer-Policy", "no-referrer")
      .send(isiHalaman);
  });

  // Nama berkas di assets/ memuat hash isinya (dibuat Vite), jadi boleh disimpan selamanya.
  const assets = join(folder, "assets");
  for (const nama of daftarBerkas(assets)) {
    sajikan(
      `/assets/${nama}`,
      readFileSync(join(assets, nama)),
      TIPE[extname(nama)]!,
      "public, max-age=31536000, immutable",
    );
  }
  // Manifest dan ikon (dari apps/web/public) berada di akar dist.
  for (const nama of daftarBerkas(folder)) {
    sajikan(`/${nama}`, readFileSync(join(folder, nama)), TIPE[extname(nama)]!, "no-cache");
  }
}
