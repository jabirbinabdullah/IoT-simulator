/**
 * Pembatas laju "ember token" (token bucket) — dipakai untuk join (B3), login dosen,
 * perintah aktuator (B5), dan pesan MQTT per perangkat.
 *
 * Cara kerja: setiap kunci (mis. alamat IP) punya ember berisi paling banyak `kapasitas` token.
 * Setiap permintaan mengambil 1 token. Token terisi lagi sebanyak `isiPerDetik` per detik.
 * Ember kosong → permintaan ditolak, dan pemanggil diberi tahu berapa lama harus menunggu.
 *
 *   kapasitas = berapa banyak permintaan boleh "sekaligus" (ledakan singkat)
 *   isiPerDetik = laju rata-rata jangka panjang
 *
 * Waktu memakai jam server yang disuntikkan (B10), jadi tes bisa memajukan waktu sendiri.
 * Memori dibatasi: ember yang sudah penuh lagi dibuang (sama saja dengan ember baru), dan
 * jumlah kunci tidak boleh melebihi `maksKunci`.
 */

export interface OpsiEmberToken {
  /** jumlah token maksimal di satu ember (> 0) */
  kapasitas: number;
  /** token yang terisi kembali per detik (> 0) */
  isiPerDetik: number;
  /** batas jumlah kunci yang diingat sekaligus (bawaan 10 000) */
  maksKunci?: number;
  /** sumber waktu ms epoch (bawaan Date.now) */
  jam?: () => number;
}

export interface HasilAmbil {
  boleh: boolean;
  /** sisa token setelah pengambilan (dibulatkan ke bawah) */
  sisa: number;
  /** bila ditolak: ms sampai token cukup lagi (untuk header Retry-After); 0 bila boleh */
  tungguMs: number;
}

interface Ember {
  token: number;
  terakhir: number;
}

export class EmberToken {
  private readonly kapasitas: number;
  private readonly isiPerMs: number;
  private readonly maksKunci: number;
  private readonly jam: () => number;
  private readonly ember = new Map<string, Ember>();

  constructor(opsi: OpsiEmberToken) {
    if (!(opsi.kapasitas > 0) || !Number.isFinite(opsi.kapasitas)) {
      throw new RangeError("kapasitas harus > 0");
    }
    if (!(opsi.isiPerDetik > 0) || !Number.isFinite(opsi.isiPerDetik)) {
      throw new RangeError("isiPerDetik harus > 0");
    }
    const maksKunci = opsi.maksKunci ?? 10_000;
    if (!Number.isInteger(maksKunci) || maksKunci < 1) {
      throw new RangeError("maksKunci harus bilangan bulat ≥ 1");
    }
    this.kapasitas = opsi.kapasitas;
    this.isiPerMs = opsi.isiPerDetik / 1000;
    this.maksKunci = maksKunci;
    this.jam = opsi.jam ?? Date.now;
  }

  /** Mengambil `jumlah` token (bawaan 1) dari ember milik `kunci`. */
  ambil(kunci: string, jumlah = 1): HasilAmbil {
    if (!(jumlah > 0) || !Number.isFinite(jumlah)) throw new RangeError("jumlah harus > 0");
    const kini = this.jam();
    const e = this.isiUlang(kunci, kini);

    if (e.token >= jumlah) {
      e.token -= jumlah;
      return { boleh: true, sisa: Math.floor(e.token), tungguMs: 0 };
    }
    // Permintaan lebih besar dari kapasitas tidak akan pernah bisa dipenuhi.
    const tungguMs =
      jumlah > this.kapasitas ? Infinity : Math.ceil((jumlah - e.token) / this.isiPerMs);
    return { boleh: false, sisa: Math.floor(e.token), tungguMs };
  }

  /**
   * Mengintip tanpa mengambil: apakah `jumlah` token tersedia sekarang? Dipakai untuk ember
   * "hanya yang gagal": cek dulu, dan baru `ambil()` setelah permintaan terbukti gagal.
   * Tidak menambah kunci baru ke ingatan.
   */
  tersedia(kunci: string, jumlah = 1): HasilAmbil {
    const kini = this.jam();
    const e = this.ember.get(kunci);
    const token = e ? this.tokenSaatIni(e, kini) : this.kapasitas;
    if (token >= jumlah) return { boleh: true, sisa: Math.floor(token), tungguMs: 0 };
    const tungguMs =
      jumlah > this.kapasitas ? Infinity : Math.ceil((jumlah - token) / this.isiPerMs);
    return { boleh: false, sisa: Math.floor(token), tungguMs };
  }

  /** Mengosongkan ingatan untuk satu kunci (mis. setelah login dosen berhasil). */
  lupakan(kunci: string): void {
    this.ember.delete(kunci);
  }

  /** Jumlah kunci yang sedang diingat (untuk tes dan pemantauan). */
  get ukuran(): number {
    return this.ember.size;
  }

  /** Membuang ember yang sudah terisi penuh lagi; panggil berkala (mis. tiap menit). */
  bersihkan(): void {
    const kini = this.jam();
    for (const [kunci, e] of this.ember) {
      if (this.tokenSaatIni(e, kini) >= this.kapasitas) this.ember.delete(kunci);
    }
  }

  private tokenSaatIni(e: Ember, kini: number): number {
    // Jam mundur (mis. jam laptop disetel ulang) tidak boleh mengurangi atau menambah token.
    const selang = Math.max(0, kini - e.terakhir);
    return Math.min(this.kapasitas, e.token + selang * this.isiPerMs);
  }

  private isiUlang(kunci: string, kini: number): Ember {
    let e = this.ember.get(kunci);
    if (e) {
      e.token = this.tokenSaatIni(e, kini);
      // Jam mundur: titik isi ulang ikut dipindah ke jam baru (token tidak berubah), supaya isi
      // ulang jalan lagi dan tidak membeku sampai jam menyusul (review 4.5, T1).
      e.terakhir = kini;
      return e;
    }
    if (this.ember.size >= this.maksKunci) {
      this.bersihkan();
      // Masih penuh: buang kunci tertua (urutan sisip Map) supaya memori tetap terbatas.
      while (this.ember.size >= this.maksKunci) {
        const tertua = this.ember.keys().next().value;
        if (tertua === undefined) break;
        this.ember.delete(tertua);
      }
    }
    e = { token: this.kapasitas, terakhir: kini };
    this.ember.set(kunci, e);
    return e;
  }
}
