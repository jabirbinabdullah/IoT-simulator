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
 * Karakter yang tidak terlihat di layar tetapi bisa mengacaukan tampilan. Teks yang tampil ke
 * kelas tidak boleh memuatnya:
 *  - \p{Cc} kontrol (mis. baris baru) dan \p{Cf} format (mis. zero-width U+200B, pembalik arah U+202E);
 *  - \p{Zl} \p{Zp} pemisah baris/paragraf U+2028/U+2029, dan \p{Cs} surrogate tunggal (review 2.9, C11);
 *  - "huruf kosong" yang tampak seperti spasi tetapi lolos trim(): pengisi Hangul U+115F, U+1160,
 *    U+3164, U+FFA0 dan braille kosong U+2800 (review 2.9, C11).
 */
export const POLA_TANPA_KARAKTER_TERSEMBUNYI = /^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}ᅟᅠㅤﾠ⠀]*$/u;

/** Tanda kombinasi (aksen) maksimal berturut-turut; lebih dari ini = teks "Zalgo" (C11). */
const TANDA_KOMBINASI_BERLEBIH = /\p{M}{4,}/u;

/** Minimal satu karakter yang benar-benar terlihat: huruf, angka, tanda baca, atau simbol/emoji (B6). */
const KARAKTER_TERLIHAT = /[\p{L}\p{N}\p{P}\p{S}]/u;

/** Tanda kombinasi di awal teks menempel pada apa pun yang tampil sebelumnya di layar (B6). */
const DIAWALI_TANDA_KOMBINASI = /^\p{M}/u;

/**
 * Teks bebas yang tampil ke kelas (pesan dosen, judul sesi): maksimal `maks` karakter, tanpa
 * karakter tersembunyi, tanpa tumpukan tanda kombinasi, dan tidak boleh hanya spasi.
 * Review 3.8c R-B (B6): wajib memuat minimal satu karakter terlihat dan tidak boleh diawali tanda
 * kombinasi, supaya teks seperti "\u034F" atau "\uFE0F" (lolos aturan lain) tidak tampil sebagai
 * pengumuman kosong.
 */
export function teksTampil(maks: number, nama: string) {
  return z
    .string()
    .max(maks, { abort: true }) // string raksasa ditolak sebelum regex dijalankan (C12)
    .regex(POLA_TANPA_KARAKTER_TERSEMBUNYI, `${nama} berisi karakter tersembunyi`)
    .refine((s) => !TANDA_KOMBINASI_BERLEBIH.test(s), `${nama} berisi tumpukan tanda aksen`)
    .refine((s) => s.trim().length > 0, `${nama} tidak boleh kosong`)
    .refine((s) => KARAKTER_TERLIHAT.test(s), `${nama} harus memuat huruf, angka, atau tanda yang terlihat`)
    .refine((s) => !DIAWALI_TANDA_KOMBINASI.test(s), `${nama} tidak boleh diawali tanda aksen`);
}

/**
 * Satu karakter nama dan pemisah yang boleh. Huruf dibatasi ke daftar putih: ASCII, Latin-1
 * (À–ÿ tanpa × dan ÷), dan Latin Extended-A (Ā–ſ). Itu sudah cukup untuk nama Indonesia dan
 * Eropa. Huruf Latin lain (IPA, small caps, huruf insular, mis. ǀ ꞵ ǝ ʙ) ditolak karena banyak
 * yang tampak sama dengan huruf biasa dan bisa dipakai menyamar (review 3.2, T1).
 */
const KAR_NAMA = String.raw`[A-Za-zÀ-ÖØ-öø-ſ]|[0-9._\-]`;
const POLA_NAMA = new RegExp(String.raw`^(?:${KAR_NAMA})(?:(?:${KAR_NAMA}| ){0,18}(?:${KAR_NAMA}))$`, "v");

/**
 * Nama panggilan: 2–20 karakter berupa huruf Latin (huruf beraksen seperti é atau ñ boleh),
 * angka 0–9, spasi, atau tanda - _ . — tidak boleh diawali/diakhiri spasi.
 *
 * Keamanan (review tugas 2.3):
 * - Nama dinormalisasi NFKC dulu, jadi huruf lebar "Ｂｕｄｉ" menjadi "Budi".
 * - Hanya huruf Latin dari daftar putih (lihat KAR_NAMA), supaya tidak ada nama kembar yang
 *   tampak sama, mis. "Вudi" (B Sirilik) atau "ʙudi" (small caps) yang menyamar sebagai "Budi".
 *   Akibatnya nama beraksara lain (Jawa, Arab, Sirilik, Han) ditolak. Keputusan sadar untuk MVP.
 * - Nama dengan lima angka atau lebih (di mana pun letaknya) ditolak, supaya NIM tidak dipakai
 *   sebagai nama, termasuk NIM yang dipecah seperti "Budi 2101 2345 67" (review 2.9, C6).
 * - Nama wajib memuat minimal satu huruf, jadi "..." atau "--" ditolak (review 2.9, C7).
 * Saringan kata tidak pantas dan keunikan nama dikerjakan server (Fase 3), bukan di sini.
 */
export const namaPanggilan = z
  .string()
  .max(80, { abort: true })
  .normalize("NFKC")
  .regex(POLA_NAMA, "nama panggilan: 2–20 karakter huruf Latin, angka, spasi, atau - _ .")
  .refine((s) => (s.match(/[0-9]/g)?.length ?? 0) < 5, "nama panggilan tidak boleh berisi NIM atau banyak angka")
  .refine((s) => /\p{L}/u.test(s), "nama panggilan harus memuat minimal satu huruf");

/** Jenis tantangan (arsitektur.md §5). */
export const JENIS_TANTANGAN = ["lompat_n", "langkah_n", "semua_diam"] as const;
export const jenisTantangan = z.enum(JENIS_TANTANGAN);

/** Target tantangan: jumlah lompatan/langkah, atau lama diam (detik) untuk semua_diam. */
export const targetTantangan = z.int().min(1).max(200);
