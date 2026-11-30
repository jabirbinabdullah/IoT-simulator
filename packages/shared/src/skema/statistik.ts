/**
 * Statistik — kelas/{sesi}/statistik (server → semua, QoS 0, retained, tiap 1 dtk)
 * Ringkasan kelas untuk tab Aplikasi di HP dan dashboard proyektor.
 * Acuan: docs/skema-pesan.md §5
 */
import { z } from "zod";
import { cacah, idPendek, jenisTantangan, namaPanggilan, targetTantangan, versi, waktu } from "./umum.js";

export const skemaStatistik = z.strictObject({
  v: versi,
  ts: waktu,
  online: z.strictObject({ hp: cacah, virtual: cacah }),
  /** jumlah HP asli per aktivitas (perangkat virtual tidak dihitung) */
  activities: z.strictObject({
    diam: cacah,
    jalan: cacah,
    lari: cacah,
    lompat: cacah,
    tidak_diketahui: cacah,
  }),
  total_steps: cacah,
  total_jumps: cacah,
  /** null bila tidak ada tantangan yang berjalan */
  challenge: z
    .strictObject({
      id: idPendek,
      kind: jenisTantangan,
      target: targetTantangan,
      completed: cacah,
      ends_at: waktu,
    })
    .nullable(),
  /** maksimal 5 entri, hanya HP asli */
  leaderboard: z
    .array(
      z.strictObject({
        nickname: namaPanggilan,
        value: cacah,
        rank: z.int().min(1),
      }),
    )
    .max(5),
});

export type Statistik = z.infer<typeof skemaStatistik>;
