/**
 * Peredam peristiwa: satu kunci (mis. "perangkat:alasan") paling banyak dicatat 1× per selang
 * (bawaan 1 menit). Percobaan di antaranya tidak dicatat, tetapi dihitung (`diredam`).
 *
 *   percobaan ──► sudah lewat selang? ──ya──► catat sekarang (dengan berulang = diredam sebelumnya)
 *                        │
 *                       tidak ──► diredam++ (tidak dicatat)
 *
 *   bersihkan() tiap menit: entri yang selangnya sudah lewat dihapus. Bila masih ada hitungan
 *   `diredam`, hitungan itu dicatat dulu sebagai satu baris (review akhir 3.5, R-3), supaya
 *   percobaan terakhir tidak hilang tanpa jejak.
 *
 * Dipakai untuk tolak_auth (broker) dan tolak_skema/tolak_rate (ingest, tugas 3.6). Tabel
 * peristiwa tampil di proyektor, jadi tanpa peredam satu klien nakal bisa membanjirinya.
 */

export const SELANG_PEREDAM_MS = 60_000;

interface Entri<T> {
  waktu: number;
  diredam: number;
  data: T;
}

export class PeredamPeristiwa<T> {
  private readonly entri = new Map<string, Entri<T>>();
  private readonly selangMs: number;

  /**
   * @param catat dipanggil saat sebuah peristiwa boleh dicatat. `berulang` = jumlah percobaan
   *              yang diredam sejak baris sebelumnya untuk kunci yang sama (0 bila tidak ada).
   */
  constructor(
    private readonly opsi: {
      jam: () => number;
      catat: (data: T, berulang: number) => void;
      selangMs?: number;
    },
  ) {
    this.selangMs = opsi.selangMs ?? SELANG_PEREDAM_MS;
  }

  /** Laporkan satu kejadian. true bila dicatat sekarang, false bila diredam. */
  lapor(kunci: string, data: T): boolean {
    const kini = this.opsi.jam();
    const lama = this.entri.get(kunci);
    if (lama === undefined || this.lewat(lama, kini)) {
      const berulang = lama?.diredam ?? 0;
      this.entri.set(kunci, { waktu: kini, diredam: 0, data });
      this.opsi.catat(data, berulang);
      return true;
    }
    lama.diredam++;
    lama.data = data; // data terbaru, dipakai bila hitungan dibuang oleh bersihkan()
    return false;
  }

  /**
   * Hapus entri yang selangnya sudah lewat. Hitungan `diredam` yang tertunda dicatat dulu
   * (R-3). Galat dari `catat` tidak menghentikan pembersihan entri lain.
   */
  bersihkan(): void {
    const kini = this.opsi.jam();
    for (const [kunci, e] of this.entri) {
      if (!this.lewat(e, kini)) continue;
      this.entri.delete(kunci);
      if (e.diredam > 0) {
        try {
          this.opsi.catat(e.data, e.diredam);
        } catch {
          // mis. sesinya baru dihapus; abaikan
        }
      }
    }
  }

  /** Lupakan semua entri yang datanya cocok (mis. sesi dihapus), tanpa mencatat. */
  lupakan(cocok: (data: T) => boolean): void {
    for (const [kunci, e] of this.entri) if (cocok(e.data)) this.entri.delete(kunci);
  }

  /** Jumlah entri yang disimpan (untuk tes). */
  get ukuran(): number {
    return this.entri.size;
  }

  private lewat(e: Entri<T>, kini: number): boolean {
    // Jam mundur (kini < waktu) dianggap lewat, supaya entri tidak tertahan selamanya.
    return kini - e.waktu >= this.selangMs || kini < e.waktu;
  }
}
