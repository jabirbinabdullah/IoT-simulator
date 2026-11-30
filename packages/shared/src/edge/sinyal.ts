/**
 * Pembangkit sinyal accelerometer SINTETIS (buatan).
 *
 * Kegunaan:
 *  - Fase 2: menguji algoritma edge (fitur, langkah, lompatan, klasifikasi) tanpa HP asli.
 *  - Fase 4: sumber data perangkat virtual di simulator.
 *
 * Bentuk keluaran meniru DeviceMotion `accelerationIncludingGravity` di HP:
 * sampel {t, x, y, z} dalam m/s², ±50 Hz, dengan sedikit jitter waktu dan derau.
 *
 * Model sederhana: percepatan total = arah_gravitasi × m(t) + derau, dengan m(t) besar
 * percepatan "vertikal" yang bentuknya bergantung aktivitas. Arah gravitasi dipilih acak
 * (sesuai benih) supaya algoritma terbukti tidak bergantung pada posisi HP di saku/tangan.
 *
 * Deterministik: benih (seed) yang sama selalu menghasilkan sinyal yang sama persis,
 * sehingga tes bisa diulang. Tidak memakai Math.random().
 */
import { G } from "../konstanta.js";

/** Satu sampel accelerometer: waktu (ms) dan percepatan 3 sumbu (m/s², termasuk gravitasi). */
export interface Sampel {
  t: number;
  x: number;
  y: number;
  z: number;
}

/**
 * Aktivitas yang bisa dibangkitkan. `kocok` = HP dikocok di tangan (cepat dan tidak
 * teratur), yang seharusnya diklasifikasi `tidak_diketahui`.
 */
export const AKTIVITAS_SINTETIS = ["diam", "jalan", "lari", "lompat", "kocok"] as const;
export type AktivitasSintetis = (typeof AKTIVITAS_SINTETIS)[number];

export interface OpsiSinyal {
  aktivitas: AktivitasSintetis;
  /** Lama sinyal (ms), > 0. */
  durasi_ms: number;
  /** Benih acak. Bawaan 1. */
  benih?: number;
  /** Waktu sampel pertama (ms). Bawaan 0. */
  t0?: number;
  /** Frekuensi sampel (Hz), 10–200. Bawaan 50 (umum di HP). */
  frek_sampel_hz?: number;
  /** Jitter waktu antar sampel (ms), 0 sampai setengah periode. Bawaan 2. */
  jitter_ms?: number;
  /** Simpangan baku derau per sumbu (m/s²). Bawaan bergantung aktivitas. */
  derau?: number;
  /** Frekuensi langkah (Hz) untuk jalan/lari, atau frekuensi kocokan. Bawaan per aktivitas. */
  frek_hz?: number;
  /** Amplitudo gerak (m/s²) untuk jalan/lari/kocok. Bawaan per aktivitas. */
  amplitudo?: number;
  /** Jarak antar awal lompatan (ms) untuk lompat, minimal 800. Bawaan 1000. */
  periode_lompat_ms?: number;
}

/** "Kunci jawaban" sinyal: berapa langkah dan lompatan yang sebenarnya dibangkitkan. */
export interface KebenaranSinyal {
  langkah: number;
  lompatan: number;
}

export interface HasilSinyal {
  sampel: Sampel[];
  kebenaran: KebenaranSinyal;
}

/**
 * Nilai bawaan per aktivitas (draf, kira-kira sesuai pustaka tentang accelerometer HP di saku).
 * Dipilih agar jatuh di dalam ambang AMBANG (konstanta.ts) dengan jarak aman:
 *  - jalan: 1,8 Hz, std |a| ≈ A/√2 ≈ 1,8 m/s²  (syarat: 1,2–2,3 Hz, std > 0,8)
 *  - lari:  2,8 Hz, std |a| ≈ 3,5 m/s², |a| min ≈ 0,5 g (derau bisa menurunkannya ke ±0,35 g),
 *           tetapi puncak hanya ±1,6 g → tidak memenuhi syarat lompatan (melayang DAN > 2 g)
 *  - lompat: melayang ≈ 0,05 g (< 0,4), mendarat ≈ 3,5 g (> 2,0)
 *  - kocok: 7 Hz tidak teratur, puncak < 2 g → tidak memenuhi syarat lompatan
 */
export const BAWAAN_SINYAL = {
  diam: { derau: 0.05 },
  jalan: { frek_hz: 1.8, amplitudo: 2.5, derau: 0.3 },
  lari: { frek_hz: 2.8, amplitudo: 5, derau: 0.4 },
  lompat: { periode_lompat_ms: 1000, derau: 0.3 },
  kocok: { frek_hz: 7, amplitudo: 6, derau: 0.8 },
} as const;

/**
 * Profil satu lompatan (ms sejak awal lompatan) → besar percepatan |a| (m/s²).
 *   0–150   jongkok  : |a| turun ke ±0,7 g
 *   150–300 tolakan  : |a| naik ke ±2,5 g
 *   300–650 melayang : |a| ≈ 0,05 g (jatuh bebas)
 *   650–750 mendarat : |a| melonjak ke ±3,5 g
 *   750–…   berdiri  : kembali ke 1 g
 */
export const PROFIL_LOMPAT = {
  jongkok_akhir_ms: 150,
  tolak_akhir_ms: 300,
  melayang_akhir_ms: 650,
  mendarat_akhir_ms: 750,
  jongkok_g: 0.7,
  tolak_g: 2.5,
  melayang_g: 0.05,
  mendarat_g: 3.5,
} as const;

/** Pembangkit acak berbenih (mulberry32): cepat, kecil, dan deterministik. Hasil di [0, 1). */
export function acakBerbenih(benih: number): () => number {
  let a = benih >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Derau normal (Gauss) dengan rata-rata 0 dan simpangan baku 1 (metode Box–Muller). */
function gauss(acak: () => number): number {
  const u = 1 - acak(); // (0, 1], supaya log(u) tidak -∞
  const v = acak();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** Vektor satuan berarah acak (seragam di permukaan bola). */
function arahAcak(acak: () => number): [number, number, number] {
  const z = 2 * acak() - 1;
  const sudut = 2 * Math.PI * acak();
  const r = Math.sqrt(1 - z * z);
  return [r * Math.cos(sudut), r * Math.sin(sudut), z];
}

/** Setengah gelombang sinus dari 0 ke puncak lalu kembali ke 0, untuk p di [0, 1]. */
const setengahSinus = (p: number) => Math.sin(Math.PI * p);

/** |a| (m/s²) pada waktu `dt` ms sejak awal suatu lompatan. */
function besarLompat(dt: number): number {
  const P = PROFIL_LOMPAT;
  if (dt < P.jongkok_akhir_ms) {
    return G + (P.jongkok_g - 1) * G * setengahSinus(dt / P.jongkok_akhir_ms);
  }
  if (dt < P.tolak_akhir_ms) {
    const p = (dt - P.jongkok_akhir_ms) / (P.tolak_akhir_ms - P.jongkok_akhir_ms);
    return G + (P.tolak_g - 1) * G * setengahSinus(p);
  }
  if (dt < P.melayang_akhir_ms) return P.melayang_g * G;
  if (dt < P.mendarat_akhir_ms) {
    const p = (dt - P.melayang_akhir_ms) / (P.mendarat_akhir_ms - P.melayang_akhir_ms);
    // naik dari ±0 g (akhir melayang) ke puncak pendaratan, lalu turun ke 1 g
    return p < 0.5
      ? P.melayang_g * G + (P.mendarat_g - P.melayang_g) * G * Math.sin(Math.PI * p)
      : G + (P.mendarat_g - 1) * G * Math.sin(Math.PI * p);
  }
  return G;
}

function pastikan(syarat: boolean, pesan: string): void {
  if (!syarat) throw new RangeError(`buatSinyal: ${pesan}`);
}

/**
 * Bangkitkan sinyal accelerometer sintetis untuk satu aktivitas.
 * Waktu sampel selalu naik (monoton), dan semua sampel berada di [t0, t0 + durasi_ms).
 */
export function buatSinyal(opsi: OpsiSinyal): HasilSinyal {
  const bawaan = BAWAAN_SINYAL[opsi.aktivitas] as Partial<Record<string, number>>;
  pastikan(bawaan !== undefined, `aktivitas tidak dikenal: ${String(opsi.aktivitas)}`);

  const durasi = opsi.durasi_ms;
  const t0 = opsi.t0 ?? 0;
  const fs = opsi.frek_sampel_hz ?? 50;
  const periode = 1000 / fs;
  const jitter = opsi.jitter_ms ?? 2;
  const derau = opsi.derau ?? bawaan.derau ?? 0;
  const frek = opsi.frek_hz ?? bawaan.frek_hz ?? 0;
  const amp = opsi.amplitudo ?? bawaan.amplitudo ?? 0;
  const periodeLompat = opsi.periode_lompat_ms ?? bawaan.periode_lompat_ms ?? 1000;

  pastikan(Number.isFinite(durasi) && durasi > 0, "durasi_ms harus > 0");
  pastikan(Number.isFinite(t0), "t0 harus bilangan terhingga");
  pastikan(Number.isFinite(fs) && fs >= 10 && fs <= 200, "frek_sampel_hz harus 10–200");
  pastikan(Number.isFinite(jitter) && jitter >= 0 && jitter < periode / 2, "jitter_ms harus 0 s.d. < setengah periode sampel");
  pastikan(Number.isFinite(derau) && derau >= 0, "derau harus ≥ 0");
  pastikan(Number.isFinite(frek) && frek >= 0 && frek < fs / 2, "frek_hz harus ≥ 0 dan < setengah frek_sampel_hz (Nyquist)");
  pastikan(Number.isFinite(amp) && amp >= 0, "amplitudo harus ≥ 0");
  pastikan(Number.isFinite(periodeLompat) && periodeLompat >= PROFIL_LOMPAT.mendarat_akhir_ms + 50, "periode_lompat_ms minimal 800");

  const acak = acakBerbenih(opsi.benih ?? 1);
  const [gx, gy, gz] = arahAcak(acak); // arah gravitasi relatif terhadap HP
  const [kx, ky, kz] = arahAcak(acak); // arah kocokan (hanya untuk kocok)

  const sampel: Sampel[] = [];
  const n = Math.ceil(durasi / periode);
  for (let i = 0; i < n; i++) {
    const dt = Math.min(Math.max(i * periode + (2 * acak() - 1) * jitter, 0), durasi - 1e-6);
    const detik = dt / 1000;

    let m = G; // besar percepatan searah gravitasi
    let kocok = 0; // tambahan ke arah kocokan
    switch (opsi.aktivitas) {
      case "jalan":
      case "lari":
        m = G + amp * Math.sin(2 * Math.PI * frek * detik);
        break;
      case "lompat":
        m = besarLompat(dt % periodeLompat);
        break;
      case "kocok":
        // frekuensi sedikit "goyah" supaya tidak teratur seperti langkah
        kocok = amp * Math.sin(2 * Math.PI * frek * detik + 1.5 * Math.sin(2 * Math.PI * 0.7 * detik));
        break;
      case "diam":
        break;
    }

    sampel.push({
      t: t0 + dt,
      x: gx * m + kx * kocok + derau * gauss(acak),
      y: gy * m + ky * kocok + derau * gauss(acak),
      z: gz * m + kz * kocok + derau * gauss(acak),
    });
  }

  return { sampel, kebenaran: hitungKebenaran(opsi.aktivitas, durasi, frek, periodeLompat) };
}

/**
 * Jumlah langkah/lompatan sebenarnya:
 *  - jalan/lari: satu langkah = satu puncak sinus, pada (k + ¼) / frek detik.
 *  - lompat: satu lompatan dihitung bila pendaratannya selesai sebelum sinyal berakhir.
 */
function hitungKebenaran(
  aktivitas: AktivitasSintetis,
  durasi: number,
  frek: number,
  periodeLompat: number,
): KebenaranSinyal {
  if ((aktivitas === "jalan" || aktivitas === "lari") && frek > 0) {
    let langkah = 0;
    while (((langkah + 0.25) / frek) * 1000 < durasi) langkah++;
    return { langkah, lompatan: 0 };
  }
  if (aktivitas === "lompat") {
    let lompatan = 0;
    while (lompatan * periodeLompat + PROFIL_LOMPAT.mendarat_akhir_ms <= durasi) lompatan++;
    return { langkah: 0, lompatan };
  }
  return { langkah: 0, lompatan: 0 };
}
