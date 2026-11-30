/**
 * Siaran — kelas/{sesi}/siaran (server → semua perangkat, QoS 1)
 * Acuan: docs/skema-pesan.md §4
 */
import { z } from "zod";
import { teksSingkat } from "./perintah.js";
import { idPendek, jenisTantangan, targetTantangan, versi, waktu } from "./umum.js";

/** Tantangan yang sedang berjalan, seperti diumumkan ke semua HP. */
export const skemaTantanganAktif = z.strictObject({
  id: idPendek,
  kind: jenisTantangan,
  target: targetTantangan,
  ends_at: waktu,
});

const dasar = { v: versi, ts: waktu };

export const skemaSiaran = z.discriminatedUnion("type", [
  z.strictObject({ ...dasar, type: z.literal("tantangan_mulai"), challenge: skemaTantanganAktif }),
  z.strictObject({
    ...dasar,
    type: z.literal("tantangan_selesai"),
    challenge_id: idPendek,
    /** hanya untuk tantangan kolektif (semua_diam): kelas menang atau kalah */
    success: z.boolean().optional(),
  }),
  z.strictObject({ ...dasar, type: z.literal("pengumuman"), text: teksSingkat }),
  z.strictObject({ ...dasar, type: z.literal("sesi_berakhir") }),
]);

export type Siaran = z.infer<typeof skemaSiaran>;
export type TantanganAktif = z.infer<typeof skemaTantanganAktif>;
