/**
 * "Kerangka" nama panggilan dan saringan kata kasar (B4).
 *
 * Nama yang tampil di proyektor tetap PERSIS seperti isian mahasiswa (B6). Kerangka hanya
 * dipakai di balik layar untuk dua hal:
 *  1. Keunikan: dua nama yang tampak sama di layar dianggap sama, mis. "Budi", "Budı" (i tanpa
 *     titik), "ʙudi" (B kapital kecil), "Búdi", dan "BUDI" → kerangka "budi".
 *  2. Saringan kata kasar, yang memakai bentuk yang lebih agresif lagi ("bentuk saring").
 *
 * Nama diasumsikan sudah lolos skema `namaPanggilan` (Latin, angka, spasi, - _ .).
 */
import { KATA_KASAR_SUBSTRING, KATA_KASAR_UTUH } from "./kata-kasar.js";

/**
 * Huruf Latin yang tampak seperti huruf ASCII lain, setelah huruf kecil dan aksen dibuang.
 * Sumber: daftar "confusables" Unicode (UTS #39), hanya untuk aksara Latin karena nama
 * memang hanya boleh Latin.
 */
const HURUF_MIRIP: Readonly<Record<string, string>> = {
  // huruf tanpa titik / berpalang / berkait
  ı: "i", ȷ: "j", ɩ: "i", ɪ: "i", ɨ: "i", ł: "l", ŀ: "l", ƚ: "l", ɫ: "l",
  ø: "o", ɵ: "o", ɔ: "o", đ: "d", ð: "d", ɖ: "d", ħ: "h", ƀ: "b", ɓ: "b", ʉ: "u",
  ɑ: "a", ɐ: "a", ɡ: "g", ɢ: "g", ɛ: "e", ɘ: "e", ə: "e", ƒ: "f", ɾ: "r", ʋ: "v",
  ŋ: "n", ƞ: "n", ʂ: "s", ȿ: "s", ʐ: "z", ȥ: "z", ƴ: "y", ɏ: "y", ƈ: "c", ȼ: "c",
  ƙ: "k", ƥ: "p", ƭ: "t", ʈ: "t", ɱ: "m", ɲ: "n", ʝ: "j", ɋ: "q", ʠ: "q", ⱳ: "w",
  // huruf kapital kecil (small capitals)
  ᴀ: "a", ʙ: "b", ᴄ: "c", ᴅ: "d", ᴇ: "e", ꜰ: "f", ʜ: "h", ᴊ: "j", ᴋ: "k", ʟ: "l",
  ᴍ: "m", ɴ: "n", ᴏ: "o", ᴘ: "p", ʀ: "r", ꜱ: "s", ᴛ: "t", ᴜ: "u", ᴠ: "v", ᴡ: "w",
  ʏ: "y", ᴢ: "z", ꞯ: "q",
  // ligatur yang tidak dipecah NFKC
  ß: "ss", ẞ: "ss", æ: "ae", œ: "oe", ĳ: "ij",
};

/**
 * Pasangan yang tampak sama di huruf sans-serif proyektor: I kapital = l kecil = 1, O = 0,
 * "rn" = "m", "vv" = "w". Semuanya dipetakan ke satu bentuk (setelah huruf kecil, I sudah i).
 */
function satukanBentukMirip(s: string): string {
  return s.replace(/[l1]/g, "i").replace(/0/g, "o").replace(/rn/g, "m").replace(/vv/g, "w");
}

/** Huruf kecil, buang aksen, petakan huruf mirip — dasar bagi kedua bentuk di bawah. */
function dasar(nama: string): string {
  const s = nama.normalize("NFKC").toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
  let hasil = "";
  for (const ch of s) hasil += HURUF_MIRIP[ch] ?? ch;
  return hasil;
}

/**
 * Kerangka nama untuk cek keunikan dalam satu sesi:
 * NFKC → huruf kecil → buang aksen → petakan huruf mirip → satukan I/l/1, O/0, rn/m, vv/w
 * → ringkas spasi berulang.
 */
export function kerangkaNama(nama: string): string {
  return satukanBentukMirip(dasar(nama)).replace(/\s+/g, " ").trim();
}

/** Angka yang sering dipakai menggantikan huruf ("leetspeak"). */
const ANGKA_HURUF: Readonly<Record<string, string>> = {
  "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "6": "g", "7": "t", "8": "b", "9": "g",
};

/** Satu kata → bentuk saring: hanya huruf a–z, angka-huruf dipetakan, huruf berulang diringkas. */
function bentukSaring(kata: string): string {
  return dasar(kata)
    .replace(/[0-9]/g, (d) => ANGKA_HURUF[d] ?? d)
    .replace(/[^a-z]/g, "")
    .replace(/(.)\1+/g, "$1");
}

const DAFTAR_SUBSTRING = [...new Set(KATA_KASAR_SUBSTRING.map(bentukSaring))].filter(Boolean);
const DAFTAR_UTUH = new Set(KATA_KASAR_UTUH.map(bentukSaring).filter(Boolean));

/** Apakah nama memuat kata kasar dari daftar? */
export function mengandungKataKasar(nama: string): boolean {
  // Seluruh nama tanpa pemisah: "k.o.n.t.o.l" → "kontol", "a s u" → "asu".
  for (const rapat of varian(bentukSaring(nama))) {
    if (DAFTAR_SUBSTRING.some((k) => rapat.includes(k))) return true;
    if (DAFTAR_UTUH.has(rapat)) return true;
  }
  return nama
    .split(/[\s._-]+/)
    .some((kata) => varian(bentukSaring(kata)).some((v) => DAFTAR_UTUH.has(v)));
}

/**
 * "1" dan "I" kapital bisa berarti i atau l ("k0nt01", "KONTOI"). Bentuk saring memetakannya
 * ke i; varian kedua mengganti semua i menjadi l supaya kemungkinan itu ikut dicek.
 */
function varian(s: string): string[] {
  return s.includes("i") ? [s, s.replace(/i/g, "l")] : [s];
}

export type HasilCekNama =
  | { ok: true; kerangka: string }
  | { ok: false; alasan: "nama_tidak_pantas" };

/**
 * Cek lengkap sebelum nama dipakai: tolak kata kasar, lalu kembalikan kerangkanya.
 * Pemanggil (join, ganti nama oleh dosen) membandingkan kerangka ini dengan kerangka nama
 * lain di sesi yang sama untuk menjamin keunikan.
 */
export function cekNama(nama: string): HasilCekNama {
  if (mengandungKataKasar(nama)) return { ok: false, alasan: "nama_tidak_pantas" };
  return { ok: true, kerangka: kerangkaNama(nama) };
}
