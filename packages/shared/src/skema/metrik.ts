/**
 * Metrik lapisan — kelas/{sesi}/metrik (server → monitor, QoS 0, retained, tiap 1 dtk)
 * Angka per lapisan L1–L4 untuk visualisasi aliran 4 lapisan di proyektor.
 * Acuan: docs/skema-pesan.md §6
 */
import { z } from "zod";
import { cacah, positif, versi, waktu } from "./umum.js";

/** Latensi (ms); null bila belum ada data untuk dihitung. */
const latensi = positif.nullable();

export const skemaMetrik = z.strictObject({
  v: versi,
  ts: waktu,
  l1: z.strictObject({
    devices: cacah,
    samples_per_s: positif,
    bytes_raw_per_s: positif,
  }),
  l2: z.strictObject({
    msgs_in_per_s: positif,
    bytes_in_per_s: positif,
    msgs_out_per_s: positif,
    rejected: z.strictObject({ acl: cacah, schema: cacah, rate: cacah }),
    loss_pct: z.number().min(0).max(100),
    late: cacah,
  }),
  l3: z.strictObject({
    proc_ms_p50: positif,
    db_rows_per_s: positif,
    rules_fired: cacah,
  }),
  l4: z.strictObject({
    subscribers: cacah,
    latency_ms_p50: latensi,
    latency_ms_p95: latensi,
  }),
});

export type Metrik = z.infer<typeof skemaMetrik>;
