/**
 * `devicemotion` → sampel {t, x, y, z} untuk PipelineEdge. Data mentah berhenti di HP.
 * Tidak memakai tipe DOM, karena pengendali juga dipakai tes broker asli di apps/server.
 */
import type { Sampel } from "@iot/shared";

export interface SumberSensor {
  /** Mulai mengirim sampel; hasilnya fungsi untuk berhenti. */
  mulai(terima: (s: Sampel) => void): () => void;
}

export interface JamSensor {
  /** jam HP, ms epoch (Date.now) */
  epoch(): number;
  /** jam halaman, ms sejak halaman dibuka (performance.now), sama dengan event.timeStamp */
  halaman(): number;
}

interface EventGerak extends Event {
  accelerationIncludingGravity?: { x: number | null; y: number | null; z: number | null } | null;
}

const angka = (v: number | null): v is number => Number.isFinite(v);

export function sumberGerak(target: EventTarget, jam: JamSensor): SumberSensor {
  return {
    mulai(terima) {
      // Dihitung ulang tiap mulai: jam halaman bisa tertinggal sesudah HP tidur.
      const awal = jam.epoch() - jam.halaman();
      const dengar = (e: Event) => {
        const a = (e as EventGerak).accelerationIncludingGravity;
        if (!a) return;
        const { x, y, z } = a;
        // Laptop mengirim null: itu bukan sampel, jangan dianggap 0.
        if (angka(x) && angka(y) && angka(z)) terima({ t: awal + e.timeStamp, x, y, z });
      };
      target.addEventListener("devicemotion", dengar);
      return () => target.removeEventListener("devicemotion", dengar);
    },
  };
}
