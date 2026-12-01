/**
 * Pipeline edge: menggabungkan semua langkah edge menjadi satu pesan telemetri per jendela.
 * Dipakai bersama oleh HP (Fase 5) dan perangkat virtual di simulator (Fase 4).
 *
 *   sampel → PengumpulJendela ─(jendela selesai)─┬─ hitungFitur ──────┐
 *                                                ├─ DetektorLangkah ──┤
 *                                                └─ DetektorLompatan ─┴─ klasifikasi → pesan telemetri
 *
 * Aturan pembentukan pesan (docs/arsitektur.md §7):
 *  - `steps` = 0 bila aktivitas `lompat` atau `tidak_diketahui`. Pada sinyal lompat atau HP
 *    dikocok, detektor langkah "menemukan" puluhan langkah palsu. Detektor tetap memproses
 *    setiap jendela supaya keadaannya tidak terputus.
 *  - `seq` naik 1 setiap pesan dan TIDAK kembali ke 0 saat `reset()`, supaya server tidak
 *    salah mengira ada pesan hilang atau pesan ganda.
 *  - `ts` = akhir jendela (ms epoch). Pemanggil wajib memberi `t` sampel dalam ms epoch
 *    (di HP: performance.timeOrigin + event.timeStamp).
 *  - Jendela dengan < 8 sampel (mis. sisa sebelum layar mati) tidak dikirim dan tidak memakai seq.
 *  - Angka dipotong (clamp) ke batas skema, lalu dibulatkan. Pembulatan dilakukan SETELAH
 *    klasifikasi, supaya klasifikasi memakai angka yang presisi.
 *
 * Hanya `telemetri` yang dikirim lewat MQTT. `skor` dan `langkah_terdeteksi` hanya untuk
 * tampilan edukatif di HP, jadi data mentah tetap tidak meninggalkan HP.
 */
import { BATAS_SAMPEL, JENDELA_MS, VERSI_SKEMA, WAKTU_MAKS } from "../konstanta.js";
import { langkahMaks, lompatanMaks, type Telemetri } from "../skema/telemetri.js";
import { hitungFitur } from "./fitur.js";
import { PengumpulJendela } from "./jendela.js";
import { klasifikasi, type KelasBersyarat } from "./klasifikasi.js";
import { DetektorLangkah } from "./langkah.js";
import { DetektorLompatan } from "./lompatan.js";
import type { Sampel } from "./sinyal.js";

export interface OpsiPipeline {
  /** panjang jendela (ms), bawaan 2000 */
  window_ms?: number;
  /** pembaca level baterai 0–1; null bila tidak didukung. Bila tidak diberikan → null. */
  bacaBaterai?: () => number | null;
}

export interface HasilJendela {
  /** pesan yang dikirim ke server (lolos skemaTelemetri) */
  telemetri: Telemetri;
  /** skor tiap kelas dari klasifikasi (tidak dikirim) */
  skor: Record<KelasBersyarat, number>;
  /** jumlah langkah dari detektor sebelum aturan steps = 0 (tidak dikirim) */
  langkah_terdeteksi: number;
}

/** Batas angka di skemaTelemetri (skema/telemetri.ts). */
const BATAS = {
  n: 1000,
  mag: 200,
  dom_freq_hz: 25,
  g: 20,
  bytes_raw: 100_000,
} as const;

/** Potong nilai ke [min, maks]. */
const batasi = (v: number, min: number, maks: number) => Math.min(maks, Math.max(min, v));
/** Bulatkan ke `d` angka di belakang koma. */
const bulat = (v: number, d: number) => {
  const k = 10 ** d;
  return Math.round(v * k) / k;
};

export class PipelineEdge {
  private readonly pengumpul: PengumpulJendela;
  private readonly langkah = new DetektorLangkah();
  private readonly lompatan = new DetektorLompatan();
  private readonly bacaBaterai: () => number | null;
  private seq = 0;

  constructor(opsi: OpsiPipeline = {}) {
    this.pengumpul = new PengumpulJendela(opsi.window_ms ?? JENDELA_MS);
    this.bacaBaterai = opsi.bacaBaterai ?? (() => null);
  }

  /** Jumlah sampel yang dibuang karena rusak atau mundur waktu. */
  get dibuang(): number {
    return this.pengumpul.dibuang;
  }

  /** Masukkan satu sampel. Hasilnya pesan untuk jendela yang baru selesai, atau null. */
  tambah(s: Sampel): HasilJendela | null {
    const jendela = this.pengumpul.tambah(s);
    if (jendela === null) return null;

    // Detektor selalu memproses sampel supaya keadaannya tidak terputus.
    const langkah = this.langkah.proses(jendela.sampel);
    const lompatan = this.lompatan.proses(jendela.sampel);
    // Jendela terlalu kecil (mis. sisa sebelum layar mati) tidak dikirim dan tidak memakai seq.
    if (jendela.sampel.length < BATAS_SAMPEL.min_per_jendela) return null;

    const fitur = hitungFitur(jendela.sampel);
    const hasil = klasifikasi(fitur, lompatan);
    const W = jendela.window_ms;
    const tanpaLangkah = hasil.aktivitas === "lompat" || hasil.aktivitas === "tidak_diketahui";

    const telemetri: Telemetri = {
      v: VERSI_SKEMA,
      seq: this.seq++,
      ts: batasi(Math.round(jendela.akhir), 0, WAKTU_MAKS),
      window_ms: W,
      n: batasi(fitur.n, 1, BATAS.n),
      activity: hasil.aktivitas,
      confidence: bulat(batasi(hasil.confidence, 0, 1), 2),
      steps: tanpaLangkah ? 0 : batasi(langkah, 0, langkahMaks(W)),
      jumps: batasi(lompatan, 0, lompatanMaks(W)),
      mag_mean: bulat(batasi(fitur.mag_mean, 0, BATAS.mag), 2),
      mag_std: bulat(batasi(fitur.mag_std, 0, BATAS.mag), 2),
      dom_freq_hz: bulat(batasi(fitur.dom_freq_hz, 0, BATAS.dom_freq_hz), 1),
      peak_g: bulat(batasi(fitur.peak_g, 0, BATAS.g), 2),
      min_g: bulat(batasi(fitur.min_g, 0, BATAS.g), 2),
      battery: this.baterai(),
      bytes_raw: batasi(fitur.bytes_raw, 0, BATAS.bytes_raw),
    };
    return { telemetri, skor: hasil.skor, langkah_terdeteksi: langkah };
  }

  /**
   * Mulai ulang (mis. sensor berhenti atau layar mati): jendela yang belum penuh dibuang dan
   * keadaan detektor dilupakan. `seq` tetap berlanjut.
   */
  reset(): void {
    this.pengumpul.reset();
    this.langkah.reset();
    this.lompatan.reset();
  }

  /**
   * Level baterai 0–1 yang dibulatkan ke 0,1, atau null. Pembulatan kasar disengaja (privasi,
   * review 2.9 C13): angka baterai yang presisi bisa menjadi "sidik jari" untuk mengenali HP
   * yang sama antar sesi.
   */
  private baterai(): number | null {
    let b: number | null;
    try {
      b = this.bacaBaterai();
    } catch {
      return null; // pembaca baterai gagal tidak boleh menghentikan pengiriman telemetri
    }
    if (typeof b !== "number" || !Number.isFinite(b)) return null;
    return bulat(batasi(b, 0, 1), 1);
  }
}
