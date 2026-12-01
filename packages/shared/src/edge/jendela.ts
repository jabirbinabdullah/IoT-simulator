/**
 * Pengumpul jendela berbasis WAKTU (bukan jumlah sampel).
 *
 * Sensor HP tidak selalu tepat 50 Hz: kadang 48 Hz, kadang 60 Hz, kadang tersendat.
 * Karena itu jendela dipotong menurut waktu: setiap `window_ms` (bawaan 2000 ms) sampel yang
 * terkumpul diserahkan sebagai satu jendela untuk diringkas. Jendela dibatasi setengah-terbuka
 * [mulai, mulai + window_ms), jadi satu sampel tidak pernah masuk ke dua jendela.
 *
 * Sampel rusak (nilai tidak terhingga atau di luar batas fisik, waktu di luar rentang wajar),
 * mundur waktu, atau melebihi 1000 sampel per jendela dibuang dan dihitung di `dibuang`.
 * Jika ada jeda panjang (mis. layar HP mati), jendela baru dimulai dari sampel berikutnya,
 * tanpa membuat jendela kosong.
 */
import { BATAS_SAMPEL, JENDELA_MAKS_MS, JENDELA_MIN_MS, JENDELA_MS, WAKTU_MAKS } from "../konstanta.js";
import type { Sampel } from "./sinyal.js";

/**
 * Sampel wajar: waktu di [0, WAKTU_MAKS] dan tiap sumbu terhingga dengan |nilai| ≤ batas fisik.
 * (Number.isFinite juga menolak nilai yang bukan angka.)
 */
function sampelWajar(s: Sampel): boolean {
  if (!Number.isFinite(s.t) || s.t < 0 || s.t > WAKTU_MAKS) return false;
  const maks = BATAS_SAMPEL.nilai_maks_ms2;
  return [s.x, s.y, s.z].every((v) => Number.isFinite(v) && Math.abs(v) <= maks);
}

export interface Jendela {
  /** awal jendela (ms) */
  mulai: number;
  /** akhir jendela (ms, eksklusif) = mulai + window_ms */
  akhir: number;
  window_ms: number;
  /** minimal satu sampel, urut waktu */
  sampel: Sampel[];
}

export class PengumpulJendela {
  readonly window_ms: number;
  /** jumlah sampel yang dibuang karena rusak atau mundur waktu */
  dibuang = 0;

  private mulai: number | null = null;
  private terakhir = -Infinity;
  private isi: Sampel[] = [];

  constructor(window_ms: number = JENDELA_MS) {
    if (!Number.isInteger(window_ms) || window_ms < JENDELA_MIN_MS || window_ms > JENDELA_MAKS_MS) {
      throw new RangeError(`window_ms harus bilangan bulat ${JENDELA_MIN_MS}–${JENDELA_MAKS_MS}`);
    }
    this.window_ms = window_ms;
  }

  /**
   * Masukkan satu sampel. Mengembalikan jendela yang baru SELESAI (bila sampel ini
   * melewati batas jendela), atau null bila jendela masih terisi.
   */
  tambah(s: Sampel): Jendela | null {
    if (!sampelWajar(s) || s.t <= this.terakhir) {
      this.dibuang++;
      return null;
    }

    if (this.mulai === null) {
      this.terakhir = s.t;
      this.mulai = s.t;
      this.isi = [s];
      return null;
    }

    let selesai: Jendela | null = null;
    const akhir = this.mulai + this.window_ms;
    if (s.t < akhir && this.isi.length >= BATAS_SAMPEL.maks_per_jendela) {
      this.dibuang++; // jendela sudah penuh: laju sampel tidak wajar
      return null;
    }
    this.terakhir = s.t;
    if (s.t >= akhir) {
      selesai = { mulai: this.mulai, akhir, window_ms: this.window_ms, sampel: this.isi };
      // Sampel masih di jendela berikutnya → lanjut rapat. Jeda panjang → mulai dari sampel ini.
      this.mulai = s.t < akhir + this.window_ms ? akhir : s.t;
      this.isi = [];
    }
    this.isi.push(s);
    return selesai;
  }

  /** Buang jendela yang sedang terisi (mis. saat sensor dimatikan). */
  reset(): void {
    this.mulai = null;
    this.terakhir = -Infinity;
    this.isi = [];
  }
}
