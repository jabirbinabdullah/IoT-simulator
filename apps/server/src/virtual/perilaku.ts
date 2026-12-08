/**
 * Perilaku satu perangkat virtual (tugas 4.1): jadwal aktivitas → sinyal sintetis → pipeline edge.
 * Murni: tanpa timer, jam, database, atau jaringan; semua acak berasal dari benih.
 *
 *   benih ──► ciri tetap (frekuensi, amplitudo)
 *         └─► jadwal: aktivitas diundi tiap 10–40 dtk
 *                  │
 *   jendela(t) ──► buatSinyal 50 Hz [t, t + 2 dtk) ──► PipelineEdge ──► ringkasan jendela SEBELUMNYA
 *
 * Seperti HP asli, ringkasan satu jendela baru keluar saat sampel jendela berikutnya datang.
 * Karena penggerak memanggil `jendela(sekarang)`, `ts` pesan = sekarang.
 */
import {
  acakBerbenih,
  buatSinyal,
  JENDELA_MS,
  PipelineEdge,
  type AktivitasSintetis,
  type Telemetri,
} from "@iot/shared";

/** Campuran aktivitas dalam persen (keputusan lead Fase 4 nomor 3). */
export const CAMPURAN_AKTIVITAS: Readonly<Record<AktivitasSintetis, number>> = {
  diam: 40,
  jalan: 35,
  lari: 15,
  lompat: 8,
  kocok: 2,
};

/** Lama satu aktivitas dalam jumlah jendela (5–20 jendela = 10–40 detik). */
export const SEGMEN_JENDELA = { min: 5, maks: 20 } as const;

/**
 * Rentang ciri tiap perangkat, supaya tidak seragam. Semuanya berjarak aman dari ambang
 * klasifikasi (konstanta.ts AMBANG) dan di bawah batas langkah/lompatan server (K3).
 */
const RENTANG = {
  jalan: { frek_hz: [1.6, 2.0], amplitudo: [2.0, 3.0] },
  lari: { frek_hz: [2.6, 3.0], amplitudo: [4.8, 5.4] },
  periode_lompat_ms: [1000, 1200],
} as const;

export interface HasilPerangkat {
  telemetri: Telemetri;
  /** aktivitas yang dibangkitkan untuk jendela yang diringkas (untuk tes; tidak dikirim) */
  aktivitasAsli: AktivitasSintetis;
}

export class PerangkatSintetis {
  private readonly acak: () => number;
  private readonly pipa = new PipelineEdge();
  private readonly ciri: {
    jalan: { frek_hz: number; amplitudo: number };
    lari: { frek_hz: number; amplitudo: number };
    periode_lompat_ms: number;
  };
  private aktivitas: AktivitasSintetis = "diam";
  /** sisa jendela sebelum aktivitas diundi lagi */
  private sisa = 0;
  /** aktivitas dan awal jendela yang sedang berada di dalam pipeline */
  private sebelumnya: { aktivitas: AktivitasSintetis; mulai: number } | null = null;

  constructor(benih: number) {
    this.acak = acakBerbenih(benih);
    const antara = ([a, b]: readonly [number, number]) => a + (b - a) * this.acak();
    this.ciri = {
      jalan: { frek_hz: antara(RENTANG.jalan.frek_hz), amplitudo: antara(RENTANG.jalan.amplitudo) },
      lari: { frek_hz: antara(RENTANG.lari.frek_hz), amplitudo: antara(RENTANG.lari.amplitudo) },
      periode_lompat_ms: antara(RENTANG.periode_lompat_ms),
    };
  }

  /**
   * Bangkitkan sinyal untuk jendela yang mulai di `mulaiMs` (ms epoch) dan kembalikan ringkasan
   * jendela sebelumnya, atau null bila belum ada. Pemanggil memberi `mulaiMs` yang berjarak
   * ≥ JENDELA_MS; bila lebih dekat atau mundur (jam diubah), pipeline dimulai ulang.
   */
  jendela(mulaiMs: number): HasilPerangkat | null {
    if (this.sebelumnya && mulaiMs < this.sebelumnya.mulai + JENDELA_MS) {
      this.pipa.reset();
      this.sebelumnya = null;
    }
    const aktivitas = this.aktivitasBerikut();
    const { sampel } = buatSinyal({
      aktivitas,
      durasi_ms: JENDELA_MS,
      t0: mulaiMs,
      jitter_ms: 0, // sampel pertama tepat di mulaiMs, jadi batas jendela pipeline selalu pas
      benih: Math.floor(this.acak() * 2 ** 32),
      ...(aktivitas === "jalan" || aktivitas === "lari" ? this.ciri[aktivitas] : {}),
      ...(aktivitas === "lompat" ? { periode_lompat_ms: this.ciri.periode_lompat_ms } : {}),
    });

    let hasil: HasilPerangkat | null = null;
    for (const s of sampel) {
      const h = this.pipa.tambah(s);
      if (h && this.sebelumnya) hasil = { telemetri: h.telemetri, aktivitasAsli: this.sebelumnya.aktivitas };
    }
    this.sebelumnya = { aktivitas, mulai: mulaiMs };
    return hasil;
  }

  private aktivitasBerikut(): AktivitasSintetis {
    if (this.sisa === 0) {
      let undi = this.acak() * 100;
      for (const [a, bobot] of Object.entries(CAMPURAN_AKTIVITAS) as [AktivitasSintetis, number][]) {
        this.aktivitas = a;
        undi -= bobot;
        if (undi < 0) break;
      }
      this.sisa = SEGMEN_JENDELA.min + Math.floor(this.acak() * (SEGMEN_JENDELA.maks - SEGMEN_JENDELA.min + 1));
    }
    this.sisa--;
    return this.aktivitas;
  }
}
