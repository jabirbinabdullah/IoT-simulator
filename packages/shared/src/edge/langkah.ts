/**
 * Penghitung langkah di edge.
 *
 * Cara kerja (lihat diagram di docs/arsitektur.md §7):
 *  1. Hitung |a| tiap sampel, supaya tidak bergantung posisi HP.
 *  2. Garis dasar = rata-rata bergerak |a| (konstanta waktu ±1,5 dtk), memakai timestamp asli.
 *     Tidak memakai G tetap, karena kalibrasi sensor tiap HP sedikit berbeda.
 *  3. Satu langkah dihitung saat |a| naik melewati dasar + ambang, asalkan sudah ≥ 250 ms
 *     sejak langkah terakhir. Setelah itu detektor menunggu |a| turun di bawah dasar
 *     (histeresis), supaya derau di sekitar puncak tidak terhitung dua kali.
 *
 * Detektor MENYIMPAN keadaan antar panggilan `proses()`, sehingga langkah yang terpotong
 * batas jendela tetap terhitung tepat satu kali.
 */
import { AMBANG_LANGKAH } from "../konstanta.js";
import { magnitude } from "./magnitude.js";
import type { Sampel } from "./sinyal.js";

export class DetektorLangkah {
  /** garis dasar |a| (m/s²); null sebelum sampel pertama */
  private dasar: number | null = null;
  private tTerakhir = 0;
  /** true = sedang menunggu |a| turun di bawah dasar sebelum boleh menghitung lagi */
  private diAtas = false;
  private tLangkahTerakhir = -Infinity;

  /** Proses sampel satu jendela (urut waktu). Hasil: jumlah langkah di sampel ini. */
  proses(sampel: readonly Sampel[]): number {
    const { naik_ms2, jarak_min_ms, tau_dasar_ms } = AMBANG_LANGKAH;
    let langkah = 0;
    for (const s of sampel) {
      const m = magnitude(s.x, s.y, s.z);
      if (this.dasar === null) {
        this.dasar = m;
        this.tTerakhir = s.t;
        continue;
      }
      // rata-rata bergerak eksponensial berbasis waktu (aman untuk laju sampel tak seragam)
      const dt = Math.max(0, s.t - this.tTerakhir);
      this.tTerakhir = s.t;
      this.dasar += (1 - Math.exp(-dt / tau_dasar_ms)) * (m - this.dasar);

      const selisih = m - this.dasar;
      if (this.diAtas) {
        if (selisih < 0) this.diAtas = false;
      } else if (selisih > naik_ms2 && s.t - this.tLangkahTerakhir >= jarak_min_ms) {
        langkah++;
        this.tLangkahTerakhir = s.t;
        this.diAtas = true;
      }
    }
    return langkah;
  }

  /** Lupakan semua keadaan (mis. saat sensor dimulai ulang). */
  reset(): void {
    this.dasar = null;
    this.tTerakhir = 0;
    this.diAtas = false;
    this.tLangkahTerakhir = -Infinity;
  }
}
