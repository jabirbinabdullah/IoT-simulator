/**
 * Potongan skema yang dipakai berulang oleh beberapa pesan.
 */
import { z } from "zod";
import { VERSI_SKEMA } from "../konstanta.js";

/** Setiap pesan wajib membawa versi skema: "v": 1 */
export const versi = z.literal(VERSI_SKEMA);

/** Waktu dalam milidetik epoch (bilangan bulat ≥ 0). */
export const waktu = z.int().min(0);

/** Bilangan bulat ≥ 0, mis. hitungan langkah atau jumlah perangkat. */
export const cacah = z.int().min(0);

/** Bilangan pecahan ≥ 0 (z.number() di zod 4 sudah menolak Infinity dan NaN). */
export const positif = z.number().min(0);

/** ID pendek untuk perintah dan tantangan, mis. "c7f2k9": 6–16 karakter [a-z0-9]. */
export const idPendek = z.string().regex(/^[a-z0-9]{6,16}$/, "ID harus 6–16 karakter [a-z0-9]");

/**
 * Nama panggilan: 2–20 karakter berupa huruf (termasuk huruf non-Latin), angka,
 * spasi, atau tanda - _ . — tidak boleh diawali/diakhiri spasi.
 * Saringan kata tidak pantas dikerjakan server (Fase 3), bukan di sini.
 */
export const namaPanggilan = z
  .string()
  .regex(/^[\p{L}\p{N}._-](?:[\p{L}\p{N} ._-]{0,18}[\p{L}\p{N}._-])$/u, "nama panggilan tidak valid");

/** Jenis tantangan (arsitektur.md §5). */
export const JENIS_TANTANGAN = ["lompat_n", "langkah_n", "semua_diam"] as const;
export const jenisTantangan = z.enum(JENIS_TANTANGAN);

/** Target tantangan: jumlah lompatan/langkah, atau lama diam (detik) untuk semua_diam. */
export const targetTantangan = z.int().min(1).max(200);
