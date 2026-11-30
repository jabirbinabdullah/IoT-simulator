/**
 * Ekstraksi fitur dari satu jendela sampel accelerometer.
 *
 * Semua fitur dihitung dari |a| = √(x² + y² + z²), sehingga tidak bergantung pada posisi HP.
 * Nilai di sini BELUM dibulatkan. Pembulatan dilakukan saat pesan telemetri dibentuk,
 * supaya klasifikasi memakai angka yang presisi.
 */
import { BYTES_PER_SAMPEL_MENTAH, FREK_DOMINAN, G } from "../konstanta.js";
import { magnitude } from "./magnitude.js";
import type { Sampel } from "./sinyal.js";

export interface Fitur {
  /** jumlah sampel */
  n: number;
  /** rata-rata |a| (m/s²) */
  mag_mean: number;
  /** simpangan baku |a| (m/s²): ukuran "seberapa banyak bergerak" */
  mag_std: number;
  /** |a| maksimum dalam satuan g */
  peak_g: number;
  /** |a| minimum dalam satuan g (mendekati 0 saat melayang di udara) */
  min_g: number;
  /** frekuensi dominan gerakan (Hz); 0 bila sinyal datar atau sampel terlalu sedikit */
  dom_freq_hz: number;
  /**
   * Seberapa "jelas" frekuensi dominan (0–1): porsi variasi |a| yang bisa dijelaskan oleh
   * SATU gelombang sinus di frekuensi dominan. Langkah teratur → mendekati 1; kocokan acak
   * atau derau → rendah. Fitur internal untuk klasifikasi; tidak dikirim di telemetri.
   */
  dom_kejelasan: number;
  /** perkiraan ukuran data mentah jendela ini bila dikirim apa adanya (byte) */
  bytes_raw: number;
}

/** Jumlah sampel minimal agar frekuensi dominan bermakna. */
const SAMPEL_MIN_FREKUENSI = 8;

/**
 * Variasi |a| di bawah nilai ini (m/s²) dianggap datar. Bukan 0 persis, karena sinyal yang
 * benar-benar diam pun memberi std ≈ 1e-15 akibat galat pembulatan floating-point, dan DFT
 * akan "menemukan" frekuensi palsu dari galat itu. Resolusi sensor HP jauh di atas 1e-6.
 */
const STD_MIN_FREKUENSI = 1e-6;

/** Daftar frekuensi yang diperiksa, mis. 0,5; 0,6; …; 5,0 Hz. */
const DAFTAR_FREK: readonly number[] = (() => {
  const { min_hz, maks_hz, langkah_hz } = FREK_DOMINAN;
  const jumlah = Math.round((maks_hz - min_hz) / langkah_hz) + 1;
  // dibulatkan agar 0,1 × k tidak menjadi 0,30000000000000004
  return Array.from({ length: jumlah }, (_, k) => Math.round((min_hz + k * langkah_hz) * 1000) / 1000);
})();

/**
 * Frekuensi dominan lewat DFT yang memakai timestamp asli tiap sampel
 * (bukan anggapan jarak sampel seragam), karena laju sensor HP tidak tetap.
 * Daya(f) = (Σ dᵢ·cos 2πf·tᵢ)² + (Σ dᵢ·sin 2πf·tᵢ)², dengan dᵢ = |a|ᵢ − rata-rata.
 */
function frekuensiDominan(t: number[], d: number[], std: number): { frek: number; kejelasan: number } {
  let terbaik = 0;
  let dayaTerbaik = 0;
  for (const f of DAFTAR_FREK) {
    const w = 2 * Math.PI * f;
    let re = 0;
    let im = 0;
    for (let i = 0; i < t.length; i++) {
      re += d[i]! * Math.cos(w * t[i]!);
      im += d[i]! * Math.sin(w * t[i]!);
    }
    const daya = re * re + im * im;
    if (daya > dayaTerbaik) {
      dayaTerbaik = daya;
      terbaik = f;
    }
  }
  if (dayaTerbaik <= 0) return { frek: 0, kejelasan: 0 };
  // Sinus beramplitudo A memberi |X| ≈ n·A/2 dan variasi A²/2, jadi
  // porsi variasi yang dijelaskan = 2·|X|² / (n²·std²). Dibatasi ke 1 karena sampel tak seragam.
  const n = t.length;
  return { frek: terbaik, kejelasan: Math.min(1, (2 * dayaTerbaik) / (n * n * std * std)) };
}

/** Hitung fitur satu jendela. Melempar RangeError bila tidak ada sampel. */
export function hitungFitur(sampel: readonly Sampel[]): Fitur {
  const n = sampel.length;
  if (n === 0) throw new RangeError("hitungFitur: jendela tanpa sampel");

  const m = sampel.map((s) => magnitude(s.x, s.y, s.z));
  let jumlah = 0;
  let maks = -Infinity;
  let min = Infinity;
  for (const v of m) {
    jumlah += v;
    if (v > maks) maks = v;
    if (v < min) min = v;
  }
  const mean = jumlah / n;
  let kuadrat = 0;
  for (const v of m) kuadrat += (v - mean) ** 2;
  const std = Math.sqrt(kuadrat / n);

  let dom = { frek: 0, kejelasan: 0 };
  if (n >= SAMPEL_MIN_FREKUENSI && std > STD_MIN_FREKUENSI) {
    const t0 = sampel[0]!.t;
    const detik = sampel.map((s) => (s.t - t0) / 1000);
    dom = frekuensiDominan(detik, m.map((v) => v - mean), std);
  }

  return {
    n,
    mag_mean: mean,
    mag_std: std,
    peak_g: maks / G,
    min_g: min / G,
    dom_freq_hz: dom.frek,
    dom_kejelasan: dom.kejelasan,
    bytes_raw: n * BYTES_PER_SAMPEL_MENTAH,
  };
}
