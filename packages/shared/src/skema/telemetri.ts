/**
 * Telemetri — kelas/{sesi}/perangkat/{id}/telemetri (HP → server, QoS 0)
 * Ringkasan satu jendela edge (±2 detik). Data mentah TIDAK pernah dikirim.
 * Acuan: docs/skema-pesan.md §1
 */
import { z } from "zod";
import { AKTIVITAS, JENDELA_MAKS_MS, JENDELA_MIN_MS } from "../konstanta.js";
import { cacah, versi, waktu } from "./umum.js";

export const skemaTelemetri = z
  .strictObject({
    v: versi,
    /** nomor urut jendela; celah = pesan hilang */
    seq: cacah,
    /** akhir jendela, jam HP */
    ts: waktu,
    window_ms: z.int().min(JENDELA_MIN_MS).max(JENDELA_MAKS_MS),
    /** jumlah sampel di jendela */
    n: z.int().min(1).max(1000),
    activity: z.enum(AKTIVITAS),
    confidence: z.number().min(0).max(1),
    steps: z.int().min(0).max(50),
    jumps: z.int().min(0).max(20),
    /** statistik |a| (m/s²) */
    mag_mean: z.number().min(0).max(200),
    mag_std: z.number().min(0).max(200),
    /** frekuensi dominan gerakan (Hz) */
    dom_freq_hz: z.number().min(0).max(25),
    /** |a| maksimum/minimum dalam satuan g */
    peak_g: z.number().min(0).max(20),
    min_g: z.number().min(0).max(20),
    /** level baterai 0–1; null bila browser tidak mendukung (iOS) */
    battery: z.number().min(0).max(1).nullable(),
    /**
     * perkiraan ukuran data mentah jendela ini bila dikirim apa adanya.
     * Dibatasi 100.000 B (1000 sampel × ±48 B ≈ 48 KB, dengan cadangan) agar angka
     * palsu yang sangat besar tidak merusak statistik penghematan bandwidth.
     */
    bytes_raw: z.int().min(0).max(100_000),
  })
  .refine((t) => t.min_g <= t.peak_g, {
    message: "min_g tidak boleh lebih besar dari peak_g",
    path: ["min_g"],
  });

export type Telemetri = z.infer<typeof skemaTelemetri>;
