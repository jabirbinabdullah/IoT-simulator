/**
 * "Kerangka" nama panggilan dan saringan kata kasar (B4).
 *
 * Nama yang tampil di proyektor tetap PERSIS seperti isian mahasiswa (B6). Kerangka hanya
 * dipakai di balik layar untuk dua hal:
 *  1. Keunikan: dua nama yang tampak sama di layar dianggap sama, mis. "Budi", "Budı" (i tanpa
 *     titik), "Búdi", "BUDI", dan "Bu-di" → kerangka "budi".
 *  2. Saringan kata kasar, yang memakai bentuk yang lebih agresif lagi ("bentuk saring").
 *
 * Nama diasumsikan sudah lolos skema `namaPanggilan` (huruf Latin daftar putih, angka, spasi,
 * - _ .). Pemetaan huruf di bawah sengaja lebih luas dari daftar putih itu, sebagai pengaman
 * kedua bila suatu saat ada pemanggil yang lupa memvalidasi.
 */
import { namaPanggilan } from "@iot/shared";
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
  // sisa Latin-1 / Latin Extended-A yang tidak punya bentuk dasar
  ĸ: "k", ŧ: "t", þ: "p",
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
 * → buang spasi dan tanda - _ . (di proyektor "Budi." dan "Budi" nyaris sama; review 3.2, T3).
 * Satukan bentuk mirip dijalankan setelah pemisah dibuang, jadi "r n" juga menjadi "m".
 */
export function kerangkaNama(nama: string): string {
  return satukanBentukMirip(dasar(nama).replace(/[\s._-]/g, ""));
}

/** Angka yang sering dipakai menggantikan huruf ("leetspeak"). */
const ANGKA_HURUF: Readonly<Record<string, string>> = {
  "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "6": "g", "7": "t", "8": "b", "9": "g",
};

/**
 * Satu kata → bentuk saring: hanya huruf a–z dan angka, huruf berulang diringkas
 * ("anjiiing" → "anjing"), lalu angka-huruf dipetakan ("k0nt0l" → "kontol").
 * Daftar kata kasar diubah dengan cara yang sama.
 *
 * Huruf i dan l TIDAK dilebur di sini (review ulang 3.2, R1: peleburan lalu peringkasan membuat
 * "dildo" menjadi "dido" sehingga nama "Dido" ikut ditolak). Kemiripan i/l ditangani saat
 * membandingkan (lihat `samaLonggar`).
 */
function bentukSaring(kata: string): string {
  return dasar(kata)
    .replace(/[^a-z0-9]/g, "")
    .replace(/(.)\1+/g, "$1")
    .replace(/[0-9]/g, (d) => ANGKA_HURUF[d] ?? d);
}

const DAFTAR_SUBSTRING = [...new Set(KATA_KASAR_SUBSTRING.map(bentukSaring))].filter(Boolean);
const DAFTAR_UTUH = [...new Set(KATA_KASAR_UTUH.map(bentukSaring))].filter(Boolean);
const DAFTAR_SEMUA = [...DAFTAR_SUBSTRING, ...DAFTAR_UTUH];

/**
 * Sama, dengan i dan l dianggap huruf yang sama, karena "1" dan "I" kapital bisa dibaca
 * keduanya ("k0nt01", "KONTOI", "co1i"). Panjang harus sama persis.
 */
function samaLonggar(a: string, b: string, mulai = 0): boolean {
  for (let j = 0; j < b.length; j++) {
    const x = a[mulai + j];
    const y = b[j];
    if (x === y) continue;
    if ((x === "i" || x === "l") && (y === "i" || y === "l")) continue;
    return false;
  }
  return true;
}

/** `jerami.includes(jarum)` dengan aturan i/l dari `samaLonggar`. */
function memuatLonggar(jerami: string, jarum: string): boolean {
  for (let m = 0; m + jarum.length <= jerami.length; m++) {
    if (samaLonggar(jerami, jarum, m)) return true;
  }
  return false;
}

/**
 * Memecah nama menjadi kata-kata yang dicek. Kata satu huruf yang berurutan digabung, supaya
 * kata yang dieja per huruf tetap tertangkap: "Budi a.s.u" → ["budi", "asu"],
 * "k.o.n.t.o.l" → ["kontol"]. Kata biasa TIDAK digabung dengan tetangganya, supaya
 * "Pepe Kurnia" atau "Meme Kartika" tidak terbaca sebagai kata kasar (review 3.2, T5–T6).
 */
function kataUntukDicek(nama: string): string[] {
  const hasil: string[] = [];
  let ejaan = "";
  for (const token of nama.split(/[\s._-]+/)) {
    const k = bentukSaring(token);
    if (k.length === 1) {
      ejaan += k;
      continue;
    }
    if (ejaan) hasil.push(ejaan);
    ejaan = "";
    if (k) hasil.push(k);
  }
  if (ejaan) hasil.push(ejaan);
  return hasil;
}

/** Berapa kata bertetangga yang boleh digabung saat mencari kata kasar yang dipotong. */
const GABUNG_MAKS = 3;

/**
 * Apakah nama memuat kata kasar dari daftar?
 *  1. Per kata: kata UTUH harus sama persis; kata SUBSTRING boleh ada di mana pun di dalam kata.
 *  2. Kata kasar yang dipotong ("Kon-tol", "Anj ing", "Budi As u"): gabungan 2–3 kata
 *     bertetangga ditolak bila SAMA PERSIS dengan kata kasar, jadi kata kasar itu mulai di awal
 *     sebuah kata dan berakhir tepat di akhir kata lain. "Pepe Kurnia" lolos karena "pepek"
 *     berakhir di tengah "kurnia" (review ulang 3.2, S1).
 */
export function mengandungKataKasar(nama: string): boolean {
  const kata = kataUntukDicek(nama);
  for (let i = 0; i < kata.length; i++) {
    const k = kata[i]!;
    if (DAFTAR_UTUH.some((w) => w.length === k.length && samaLonggar(k, w))) return true;
    if (DAFTAR_SUBSTRING.some((w) => memuatLonggar(k, w))) return true;

    let gabungan = k;
    for (let j = i + 1; j < Math.min(kata.length, i + GABUNG_MAKS); j++) {
      gabungan += kata[j];
      const g = gabungan;
      if (DAFTAR_SEMUA.some((w) => w.length === g.length && samaLonggar(g, w))) return true;
    }
  }
  return false;
}

export type HasilCekNama =
  | { ok: true; kerangka: string }
  | { ok: false; alasan: "nama_tidak_pantas" };

/** Kerangka awalan nama perangkat virtual ("sim-0001", tugas 3.9a). */
const KERANGKA_SIM = kerangkaNama("sim");
/** Kerangka tiap angka 0–9 (mis. 0 → "o", 1 → "l"), supaya "S1m-OO07" tetap dikenali. */
const KERANGKA_ANGKA = new Set([..."0123456789"].map((d) => kerangkaNama(d)));

/**
 * Nama yang tampak seperti nama perangkat virtual ("sim-0007", "Sim 7", "S1m-OO07") dicadangkan
 * untuk simulator (review keamanan 3.9a, R1): HP dengan nama seperti itu bisa menyamar sebagai
 * perangkat virtual di panel dosen dan proyektor. Syaratnya: nama mentah memuat angka atau pemisah
 * (spasi - _ .), dan kerangkanya = kerangka "sim" diikuti hanya kerangka angka (O = 0, l/I = 1,
 * rn = m), jadi "sim-OOOl" juga tertangkap (review ulang 3.9a). "Simon", "Simo", "SimOOOl" tetap boleh.
 */
export function namaTampakVirtual(nama: string): boolean {
  if (!/[0-9\s._-]/.test(nama)) return false;
  const k = kerangkaNama(nama);
  if (!k.startsWith(KERANGKA_SIM) || k.length === KERANGKA_SIM.length) return false;
  return [...k.slice(KERANGKA_SIM.length)].every((c) => KERANGKA_ANGKA.has(c));
}

/**
 * Cek lengkap sebelum nama dipakai: tolak kata kasar dan nama yang tampak seperti perangkat
 * virtual, lalu kembalikan kerangkanya. Pemanggil (join, ganti nama oleh dosen) membandingkan
 * kerangka ini dengan kerangka nama lain di sesi yang sama untuk menjamin keunikan.
 */
export function cekNama(nama: string): HasilCekNama {
  if (mengandungKataKasar(nama) || namaTampakVirtual(nama)) return { ok: false, alasan: "nama_tidak_pantas" };
  return { ok: true, kerangka: kerangkaNama(nama) };
}

/** Akhiran angka yang dicoba bila nama sudah dipakai: Rina2 … Rina99 (keputusan lead 3.4). */
export const AKHIRAN_MIN = 2;
export const AKHIRAN_MAKS = 99;
/** Panjang maksimal nama panggilan (sama dengan skema namaPanggilan di @iot/shared). */
const PANJANG_NAMA_MAKS = 20;

export type HasilPilihNama =
  | { ok: true; nama: string; kerangka: string }
  | { ok: false; alasan: "nama_tidak_pantas" | "nama_dipakai" };

/**
 * Memilih nama yang unik dalam satu sesi (B4, tugas 3.4).
 *
 *  1. Nama berisi kata kasar → ditolak (tanpa mencoba akhiran).
 *  2. Kerangkanya belum dipakai → nama dipakai apa adanya.
 *  3. Sudah dipakai → coba "Rina2", "Rina3", … "Rina99". Bila nama + akhiran melebihi 20
 *     karakter, nama dasarnya dipotong. Setiap calon harus lolos skema `namaPanggilan`
 *     (mis. total angka tetap < 5) dan saringan kata kasar.
 *  4. Tidak ada calon yang lolos → "nama_dipakai".
 *
 * @param nama nama yang SUDAH lolos skema `namaPanggilan` (sudah dinormalisasi NFKC)
 * @param kerangkaDipakai apakah kerangka ini sudah dipakai perangkat aktif di sesi yang sama
 */
export function pilihNamaUnik(
  nama: string,
  kerangkaDipakai: (kerangka: string) => boolean,
): HasilPilihNama {
  const cek = cekNama(nama);
  if (!cek.ok) return cek;
  if (!kerangkaDipakai(cek.kerangka)) return { ok: true, nama, kerangka: cek.kerangka };

  for (let n = AKHIRAN_MIN; n <= AKHIRAN_MAKS; n++) {
    const akhiran = String(n);
    const calon = nama.slice(0, PANJANG_NAMA_MAKS - akhiran.length).trimEnd() + akhiran;
    const sah = namaPanggilan.safeParse(calon);
    if (!sah.success || sah.data !== calon) continue;
    const c = cekNama(calon);
    if (!c.ok || kerangkaDipakai(c.kerangka)) continue;
    return { ok: true, nama: calon, kerangka: c.kerangka };
  }
  return { ok: false, alasan: "nama_dipakai" };
}
