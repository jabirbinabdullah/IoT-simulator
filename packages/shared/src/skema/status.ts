/**
 * Status — kelas/{sesi}/perangkat/{id}/status (HP → server, QoS 1)
 * Juga dipakai sebagai Last Will: { "v": 1, "state": "offline" } (tanpa ts).
 * Acuan: docs/skema-pesan.md §2
 */
import { z } from "zod";
import { versi, waktu } from "./umum.js";

/** Selisih jam HP terhadap server (ms), dibatasi ±1 hari. */
const selisihJam = z.int().min(-86_400_000).max(86_400_000);

export const skemaStatus = z.discriminatedUnion("state", [
  z.strictObject({
    v: versi,
    state: z.literal("online"),
    ts: waktu,
    clock_offset_ms: selisihJam.optional(),
  }),
  z.strictObject({
    v: versi,
    state: z.literal("latar"),
    ts: waktu,
  }),
  z.strictObject({
    v: versi,
    state: z.literal("offline"),
    /** opsional: Last Will didaftarkan saat CONNECT, jadi ts-nya pasti basi */
    ts: waktu.optional(),
  }),
]);

export type Status = z.infer<typeof skemaStatus>;
