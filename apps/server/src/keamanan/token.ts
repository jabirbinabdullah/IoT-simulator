/**
 * Token perangkat dan monitor (B2).
 *
 * - Token = 32 byte acak dari crypto.randomBytes (256 bit), ditulis base64url (43 karakter).
 * - Database HANYA menyimpan hash SHA-256 token (hex, 64 karakter). Token asli dikirim sekali
 *   ke HP saat join, lalu dilupakan server.
 * - Pembandingan memakai timingSafeEqual pada dua hash yang panjangnya selalu sama, sehingga
 *   lama pengecekan tidak membocorkan berapa karakter yang sudah cocok.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/** Jumlah byte acak per token: 32 byte = 256 bit. */
export const BYTE_TOKEN = 32;

/** Token sah: tepat 43 karakter base64url (32 byte tanpa padding "="). */
const POLA_TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** Membuat token baru. Simpan `hashToken(token)` ke DB; token asli hanya untuk HP. */
export function buatToken(): string {
  return randomBytes(BYTE_TOKEN).toString("base64url");
}

/** Apakah string berbentuk token yang sah? (pagar murah sebelum hashing) */
export function bentukTokenSah(token: unknown): token is string {
  return typeof token === "string" && POLA_TOKEN.test(token);
}

/** Hash SHA-256 token dalam hex (64 karakter). Inilah yang disimpan di kolom token_hash. */
export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

const POLA_HASH = /^[0-9a-f]{64}$/;

/**
 * Mencocokkan token kiriman klien dengan hash yang tersimpan, dalam waktu tetap.
 * Masukan yang bentuknya salah langsung ditolak (false), tanpa melempar galat.
 */
export function cocokToken(token: unknown, hashTersimpan: string): boolean {
  if (!bentukTokenSah(token) || !POLA_HASH.test(hashTersimpan)) return false;
  const a = Buffer.from(hashToken(token), "hex");
  const b = Buffer.from(hashTersimpan, "hex");
  return timingSafeEqual(a, b);
}
