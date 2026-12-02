/**
 * Login panel dosen (B7): pencocokan kata sandi dan daftar sesi login di memori.
 *
 * - Kata sandi dibandingkan lewat hash SHA-256 kedua sisi + timingSafeEqual, jadi lama
 *   pengecekan tidak bergantung pada isi atau panjang kata sandi kiriman.
 * - Setelah login, dosen mendapat token 256-bit di cookie. Server hanya menyimpan HASH token
 *   beserta waktu kedaluwarsanya (8 jam), di memori. Server dimatikan = semua login hilang,
 *   dan itu disengaja (tidak ada rahasia login yang tertinggal di disk).
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { bentukTokenSah, buatToken, hashToken } from "./token.js";

/** Lama login dosen: 8 jam (cukup untuk satu hari mengajar). */
export const LAMA_LOGIN_MS = 8 * 60 * 60 * 1000;

/** Batas jumlah login bersamaan (laptop, tablet, HP dosen …). Yang tertua dibuang. */
export const MAKS_LOGIN = 20;

const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest();

/** Cocokkan kata sandi kiriman dengan kata sandi di .env dalam waktu tetap. */
export function cocokKataSandi(kiriman: string, benar: string): boolean {
  return timingSafeEqual(sha256(kiriman), sha256(benar));
}

export class DaftarLoginDosen {
  /** hash token → waktu kedaluwarsa (ms). Map menjaga urutan sisip: yang pertama = tertua. */
  private readonly login = new Map<string, number>();

  constructor(private readonly jam: () => number = Date.now) {}

  /** Membuat login baru; mengembalikan token untuk cookie. */
  masuk(): string {
    this.bersihkan();
    while (this.login.size >= MAKS_LOGIN) {
      const tertua = this.login.keys().next().value;
      if (tertua === undefined) break;
      this.login.delete(tertua);
    }
    const token = buatToken();
    this.login.set(hashToken(token), this.jam() + LAMA_LOGIN_MS);
    return token;
  }

  /** Apakah token cookie ini login yang masih berlaku? */
  sah(token: unknown): boolean {
    if (!bentukTokenSah(token)) return false;
    const h = hashToken(token);
    const habis = this.login.get(h);
    if (habis === undefined) return false;
    if (this.jam() >= habis) {
      this.login.delete(h);
      return false;
    }
    return true;
  }

  /** Logout: hapus login milik token ini (bila ada). */
  keluar(token: unknown): void {
    if (bentukTokenSah(token)) this.login.delete(hashToken(token));
  }

  /** Buang login yang sudah kedaluwarsa. */
  bersihkan(): void {
    const kini = this.jam();
    for (const [h, habis] of this.login) if (kini >= habis) this.login.delete(h);
  }

  get jumlah(): number {
    return this.login.size;
  }
}
