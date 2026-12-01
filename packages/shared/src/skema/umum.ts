/**
 * Potongan skema yang dipakai berulang oleh beberapa pesan.
 */
import { z } from "zod";
import { VERSI_SKEMA, WAKTU_MAKS } from "../konstanta.js";

/** Setiap pesan wajib membawa versi skema: "v": 1 */
export const versi = z.literal(VERSI_SKEMA);

/** Waktu dalam milidetik epoch (bilangan bulat ≥ 0). */
export const waktu = z.int().min(0).max(WAKTU_MAKS);

/** Bilangan bulat ≥ 0, mis. hitungan langkah atau jumlah perangkat. */
export const cacah = z.int().min(0);

/** Bilangan pecahan ≥ 0 (z.number() di zod 4 sudah menolak Infinity dan NaN). */
export const positif = z.number().min(0);

/** ID pendek untuk perintah dan tantangan, mis. "c7f2k9": 6–16 karakter [a-z0-9]. */
export const idPendek = z.string().regex(/^[a-z0-9]{6,16}$/, "ID harus 6–16 karakter [a-z0-9]");

/**
 * Karakter kontrol (\p{Cc}, mis. baris baru) dan karakter format (\p{Cf}, mis. zero-width
 * U+200B atau pembalik arah U+202E) tidak terlihat di layar, tetapi bisa mengacaukan tampilan.
 * Teks yang tampil ke kelas tidak boleh memuatnya.
 */
export const POLA_TANPA_KARAKTER_TERSEMBUNYI = /^[^\p{Cc}\p{Cf}]*$/u;

/** Satu karakter nama (huruf Latin, termasuk beraksen, atau angka 0–9) dan pemisah yang boleh. */
const KAR_NAMA = String.raw`[\p{Script=Latin}&&\p{L}]|[0-9._\-]`;
const POLA_NAMA = new RegExp(String.raw`^(?:${KAR_NAMA})(?:(?:${KAR_NAMA}| ){0,18}(?:${KAR_NAMA}))$`, "v");

/**
 * Nama panggilan: 2–20 karakter berupa huruf Latin (huruf beraksen seperti é atau ñ boleh),
 * angka 0–9, spasi, atau tanda - _ . — tidak boleh diawali/diakhiri spasi.
 *
 * Keamanan (review tugas 2.3):
 * - Nama dinormalisasi NFKC dulu, jadi huruf lebar "Ｂｕｄｉ" menjadi "Budi".
 * - Hanya aksara Latin, supaya tidak ada nama kembar yang tampak sama, mis. "Вudi"
 *   (B Sirilik) yang menyamar sebagai "Budi". Akibatnya nama beraksara lain (Jawa, Arab,
 *   Sirilik, Han) ditolak. Ini keputusan sadar untuk MVP.
 * - Lima angka atau lebih berturut-turut ditolak, supaya NIM tidak dipakai sebagai nama.
 * Saringan kata tidak pantas dan keunikan nama dikerjakan server (Fase 3), bukan di sini.
 */
export const namaPanggilan = z
  .string()
  .max(80, { abort: true })
  .normalize("NFKC")
  .regex(POLA_NAMA, "nama panggilan: 2–20 karakter huruf Latin, angka, spasi, atau - _ .")
  .refine((s) => !/[0-9]{5,}/.test(s), "nama panggilan tidak boleh berisi NIM atau deret angka panjang");

/** Jenis tantangan (arsitektur.md §5). */
export const JENIS_TANTANGAN = ["lompat_n", "langkah_n", "semua_diam"] as const;
export const jenisTantangan = z.enum(JENIS_TANTANGAN);

/** Target tantangan: jumlah lompatan/langkah, atau lama diam (detik) untuk semua_diam. */
export const targetTantangan = z.int().min(1).max(200);
