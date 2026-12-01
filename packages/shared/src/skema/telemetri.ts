/**
 * Telemetri — kelas/{sesi}/perangkat/{id}/telemetri (HP → server, QoS 0)
 * Ringkasan satu jendela edge (±2 detik). Data mentah TIDAK pernah dikirim.
 * Acuan: docs/skema-pesan.md §1
 */
import { z } from "zod";
import {
  AKTIVITAS,
  AMBANG_LANGKAH,
  JARAK_MIN_LOMPAT_MS,
  JENDELA_MAKS_MS,
  JENDELA_MIN_MS,
} from "../konstanta.js";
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
  })
  // Aturan kewajaran (review keamanan 2.9, C1): HP yang curang lewat klien MQTT buatan sendiri
  // tidak bisa mengklaim langkah/lompatan yang mustahil. Aturannya sama dengan perilaku pipeline.
  .refine((t) => t.steps <= langkahMaks(t.window_ms), {
    message: "steps terlalu banyak untuk panjang jendela ini",
    path: ["steps"],
  })
  .refine((t) => t.jumps <= lompatanMaks(t.window_ms), {
    message: "jumps terlalu banyak untuk panjang jendela ini",
    path: ["jumps"],
  })
  .refine((t) => !(t.steps > 0 && (t.activity === "lompat" || t.activity === "tidak_diketahui")), {
    message: "steps harus 0 bila activity lompat atau tidak_diketahui",
    path: ["steps"],
  })
  .refine((t) => t.jumps === 0 || t.activity === "lompat", {
    message: "jumps hanya boleh > 0 bila activity lompat",
    path: ["jumps"],
  });

/** Langkah maksimal per jendela: satu langkah per jarak minimal antar langkah (250 ms). */
export function langkahMaks(window_ms: number): number {
  return Math.min(50, Math.ceil(window_ms / AMBANG_LANGKAH.jarak_min_ms));
}

/** Lompatan maksimal per jendela: satu lompatan per 300 ms (JARAK_MIN_LOMPAT_MS). */
export function lompatanMaks(window_ms: number): number {
  return Math.min(20, Math.ceil(window_ms / JARAK_MIN_LOMPAT_MS));
}

export type Telemetri = z.infer<typeof skemaTelemetri>;
