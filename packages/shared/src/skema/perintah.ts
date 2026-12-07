/**
 * Perintah — kelas/{sesi}/perangkat/{id}/perintah (server → HP, QoS 1)
 * Menggerakkan aktuator di HP: getar, warna layar, pesan, hasil tantangan.
 * HP memvalidasi setiap perintah sebelum menjalankannya (ADR-007).
 * Acuan: docs/skema-pesan.md §3
 */
import { z } from "zod";
import { idPendek, namaPanggilan, teksTampil, versi, waktu } from "./umum.js";

/** Bagian yang sama di semua perintah. */
const dasar = { v: versi, id: idPendek, ts: waktu };

/** Warna #rrggbb (huruf besar/kecil boleh). */
export const warnaHex = z.string().regex(/^#[0-9a-fA-F]{6}$/, "warna harus #rrggbb");

/** Pola getar: maksimal 10 elemen, tiap elemen 0–1000 ms. */
export const polaGetar = z.array(z.int().min(0).max(1000)).min(1).max(10);

/**
 * Teks singkat dari dosen: 1–120 karakter, tidak boleh hanya spasi, dan tanpa karakter
 * tersembunyi (baris baru, zero-width, pembalik arah). Catatan: emoji gabungan yang memakai
 * zero-width joiner (mis. 👨‍👩‍👧) ikut tertolak. Emoji tunggal tetap boleh.
 * Aturan lengkapnya ada di teksTampil() (umum.ts).
 */
export const teksSingkat = teksTampil(120, "teks");

export const skemaPerintah = z.discriminatedUnion("type", [
  z.strictObject({ ...dasar, type: z.literal("getar"), pattern: polaGetar }),
  z.strictObject({
    ...dasar,
    type: z.literal("warna"),
    color: warnaHex,
    duration_ms: z.int().min(1).max(10_000),
  }),
  z.strictObject({ ...dasar, type: z.literal("pesan"), text: teksSingkat }),
  z.strictObject({
    ...dasar,
    type: z.literal("tantangan_selesai"),
    challenge_id: idPendek,
    /** peringkat (mulai 1); null untuk tantangan kolektif */
    rank: z.int().min(1).nullable(),
  }),
  z.strictObject({ ...dasar, type: z.literal("dikeluarkan") }),
  /** Dosen mengganti nama panggilan HP ini (tugas 3.8d, K12). */
  z.strictObject({ ...dasar, type: z.literal("nama_diganti"), nickname: namaPanggilan }),
]);

export type Perintah = z.infer<typeof skemaPerintah>;
export type JenisPerintah = Perintah["type"];
