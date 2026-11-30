/**
 * Penghitung lompatan di edge.
 *
 * Lompatan = fase MELAYANG (|a| < 0,4 g, jatuh bebas) selama ≥ 100 ms, lalu dalam ≤ 400 ms
 * muncul puncak PENDARATAN (|a| > 2,0 g).
 *
 *   Darat ──|a|<0,4g──► Melayang ──≥100 ms lalu |a|≥0,4g──► TungguMendarat ──|a|>2g──► +1
 *              ▲            │ (naik lagi sebelum 100 ms)          │ (lewat 400 ms)
 *              └────────────┴─────────────────────────────────────┘
 *
 * Detektor MENYIMPAN keadaan antar panggilan `proses()`, sehingga lompatan yang terpotong
 * batas jendela tetap terhitung tepat satu kali (di jendela tempat pendaratannya).
 *
 * Keterbatasan yang disadari: HP yang jatuh lalu terbentur juga terhitung sebagai lompatan.
 */
import { AMBANG, G } from "../konstanta.js";
import { magnitude } from "./magnitude.js";
import type { Sampel } from "./sinyal.js";

type Keadaan = "darat" | "melayang" | "tunggu_mendarat";

export class DetektorLompatan {
  private keadaan: Keadaan = "darat";
  /** waktu mulai melayang, atau waktu melayang berakhir saat menunggu pendaratan (ms) */
  private tMulai = 0;

  /** Proses sampel satu jendela (urut waktu). Hasil: jumlah lompatan di sampel ini. */
  proses(sampel: readonly Sampel[]): number {
    const { melayang_g, puncak_g, melayang_min_ms, tunggu_mendarat_ms } = AMBANG.lompat;
    let lompatan = 0;
    for (const s of sampel) {
      const g = magnitude(s.x, s.y, s.z) / G;
      switch (this.keadaan) {
        case "darat":
          if (g < melayang_g) {
            this.keadaan = "melayang";
            this.tMulai = s.t;
          }
          break;
        case "melayang":
          if (g >= melayang_g) {
            if (s.t - this.tMulai >= melayang_min_ms) {
              this.keadaan = "tunggu_mendarat";
              this.tMulai = s.t;
              // sampel yang mengakhiri melayang bisa sudah merupakan puncak pendaratan
              if (g > puncak_g) {
                lompatan++;
                this.keadaan = "darat";
              }
            } else {
              this.keadaan = "darat"; // terlalu singkat: derau atau lembah langkah lari
            }
          }
          break;
        case "tunggu_mendarat":
          if (s.t - this.tMulai > tunggu_mendarat_ms) {
            this.keadaan = "darat";
            // sampel ini tetap diperiksa sebagai awal melayang baru
            if (g < melayang_g) {
              this.keadaan = "melayang";
              this.tMulai = s.t;
            }
          } else if (g > puncak_g) {
            lompatan++;
            this.keadaan = "darat";
          }
          break;
      }
    }
    return lompatan;
  }

  /** Lupakan semua keadaan (mis. saat sensor dimulai ulang). */
  reset(): void {
    this.keadaan = "darat";
    this.tMulai = 0;
  }
}
