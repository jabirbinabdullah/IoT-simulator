/**
 * Klasifikasi aktivitas berbasis aturan (di edge: HP dan perangkat virtual).
 *
 * Urutan cek (yang pertama lolos dipakai):
 *   1. lompat : ada lompatan dari DetektorLompatan, ATAU di jendela ini min_g < 0,4 dan peak_g > 2,0
 *               (jalan kedua ini menangkap jendela berisi tolakan + melayang yang pendaratannya
 *               jatuh di jendela berikutnya)
 *   2. diam   : std |a| < 0,6 m/s²
 *   3. lari   : berirama (kejelasan ≥ 0,5) dan frek ≥ 2,3 Hz dan std > 3,0 m/s²
 *   4. jalan  : berirama dan 1,2 ≤ frek ≤ 2,3 Hz dan std > 0,8 m/s²
 *   5. tidak_diketahui : selain itu (mis. HP dikocok di tangan)
 *
 * Confidence ("seberapa jauh dari garis batas"):
 *   - tiap syarat diberi skor margin s = (nilai − ambang) ÷ skala, dibatasi ke [−1, 1];
 *     s ≥ 0 berarti syarat terpenuhi (tepat di ambang dianggap lolos);
 *   - skor kelas = skor syarat yang paling lemah (min);
 *   - kelas terpilih: confidence = 0,5 + 0,5 × skor kelas (0,5 di ambang, 1 bila jauh);
 *   - tidak_diketahui: confidence = 0,5 + 0,5 × (jarak kelas terdekat dari lolos).
 */
import { AMBANG, SKALA_KEYAKINAN, type Aktivitas } from "../konstanta.js";
import type { Fitur } from "./fitur.js";

/** Kelas yang punya syarat sendiri (selain tidak_diketahui), menurut urutan cek. */
export const URUTAN_KELAS = ["lompat", "diam", "lari", "jalan"] as const;
export type KelasBersyarat = (typeof URUTAN_KELAS)[number];

export interface HasilKlasifikasi {
  aktivitas: Aktivitas;
  /** keyakinan 0–1 (belum dibulatkan) */
  confidence: number;
  /** skor tiap kelas di [−1, 1]; ≥ 0 berarti semua syaratnya terpenuhi. Hanya untuk HP. */
  skor: Record<KelasBersyarat, number>;
}

const batasi = (v: number) => Math.min(1, Math.max(-1, v));
/** skor syarat "nilai ≥ ambang" */
const diAtas = (nilai: number, ambang: number, skala: number) => batasi((nilai - ambang) / skala);
/** skor syarat "nilai ≤ ambang" */
const diBawah = (nilai: number, ambang: number, skala: number) => batasi((ambang - nilai) / skala);

/**
 * Tentukan aktivitas satu jendela dari fiturnya dan jumlah lompatan (DetektorLompatan).
 * Melempar RangeError bila fitur yang dipakai tidak terhingga atau lompatan bukan bilangan bulat ≥ 0.
 */
export function klasifikasi(fitur: Fitur, lompatan: number): HasilKlasifikasi {
  const { mag_std: std, dom_freq_hz: frek, dom_kejelasan: jelas, min_g, peak_g } = fitur;
  for (const [nama, v] of Object.entries({ mag_std: std, dom_freq_hz: frek, dom_kejelasan: jelas, min_g, peak_g })) {
    if (!Number.isFinite(v)) throw new RangeError(`klasifikasi: ${nama} harus bilangan terhingga`);
  }
  if (!Number.isInteger(lompatan) || lompatan < 0) {
    throw new RangeError("klasifikasi: lompatan harus bilangan bulat ≥ 0");
  }

  const A = AMBANG;
  const S = SKALA_KEYAKINAN;
  const irama = diAtas(jelas, A.irama.kejelasan_min, S.kejelasan);

  const skor: Record<KelasBersyarat, number> = {
    lompat: Math.max(
      lompatan >= 1 ? 1 : -1, // detektor sudah memastikan satu lompatan utuh
      Math.min(diBawah(min_g, A.lompat.melayang_g, S.melayang_g), diAtas(peak_g, A.lompat.puncak_g, S.puncak_g)),
    ),
    diam: diBawah(std, A.diam.std_maks, S.std_diam),
    lari: Math.min(irama, diAtas(frek, A.lari.frek_min, S.frek), diAtas(std, A.lari.std_min, S.std_lari)),
    jalan: Math.min(
      irama,
      diAtas(frek, A.jalan.frek_min, S.frek),
      diBawah(frek, A.jalan.frek_maks, S.frek),
      diAtas(std, A.jalan.std_min, S.std_jalan),
    ),
  };

  for (const kelas of URUTAN_KELAS) {
    if (skor[kelas] >= 0) return { aktivitas: kelas, confidence: 0.5 + 0.5 * skor[kelas], skor };
  }
  // semua skor < 0: makin jauh kelas terdekat dari lolos, makin yakin "tidak diketahui"
  const terdekat = Math.max(...URUTAN_KELAS.map((k) => skor[k]));
  return { aktivitas: "tidak_diketahui", confidence: 0.5 - 0.5 * terdekat, skor };
}
