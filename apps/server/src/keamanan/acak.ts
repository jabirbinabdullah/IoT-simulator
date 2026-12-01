/**
 * ID dan kode join acak.
 *
 * Semua karakter dipilih dengan crypto.randomInt, yang tidak berat sebelah (tanpa bias modulo)
 * dan memakai sumber acak kriptografis, sehingga ID dan kode tidak bisa ditebak dari ID lain.
 */
import { randomInt } from "node:crypto";
import { ALFABET_KODE, PANJANG_KODE, POLA_ID } from "@iot/shared";

const ALFABET_ID = "abcdefghijklmnopqrstuvwxyz0123456789";

/** Panjang ID sesi/perangkat: 12 karakter dari 36 pilihan ≈ 62 bit. Sesuai POLA_ID (8–16). */
export const PANJANG_ID = 12;

/** Panjang ID pendek (perintah, tantangan): 8 karakter ≈ 41 bit. Sesuai idPendek (6–16). */
export const PANJANG_ID_PENDEK = 8;

function acakDari(alfabet: string, panjang: number): string {
  let hasil = "";
  for (let i = 0; i < panjang; i++) hasil += alfabet[randomInt(alfabet.length)];
  return hasil;
}

/** ID sesi atau perangkat, mis. "k3x9q2m7a0bz". Selalu lolos POLA_ID (aturan topik MQTT). */
export function buatId(): string {
  return acakDari(ALFABET_ID, PANJANG_ID);
}

/** ID perintah atau tantangan, mis. "c7f2k9ab". */
export function buatIdPendek(): string {
  return acakDari(ALFABET_ID, PANJANG_ID_PENDEK);
}

/**
 * Kode join 6 karakter dari ALFABET_KODE (31 karakter, tanpa 0/O/1/I/L).
 * 31^6 ≈ 887 juta kombinasi; bersama rate limit join (B3) ini cukup sulit ditebak.
 * Keunikan terhadap sesi lain dijamin oleh UNIQUE di DB; pemanggil mencoba lagi bila bentrok.
 */
export function buatKodeJoin(): string {
  return acakDari(ALFABET_KODE, PANJANG_KODE);
}

// Pengaman: kalau aturan ID di shared berubah, server langsung gagal menyala, bukan diam-diam salah.
if (!POLA_ID.test("a".repeat(PANJANG_ID))) {
  throw new Error("PANJANG_ID tidak sesuai POLA_ID");
}
