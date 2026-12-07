/**
 * Penghitung lalu lintas per sesi (tugas 3.7a), bahan metrik lapisan `kelas/{sesi}/metrik`.
 *
 *   broker:  pesan + byte masuk (PUBLISH perangkat), pesan diteruskan, tolak_acl, waktu proses ingest
 *   ingest:  tolak skema/rate, sampel `n`, byte mentah (≤ n × 64, T7), baris DB yang ditulis
 *                         │
 *                         ▼
 *   Agregator (3.7b) tiap 1 dtk: ambil(sesi) → angka per detik (lalu di-nol-kan)
 *                                             + total ditolak sejak sesi mulai (D4)
 *
 * Hanya angka; tidak ada isi pesan, topik, atau identitas yang disimpan (B2).
 */

/** T7: byte mentah yang diakui paling banyak n × 64 (HP nakal tidak bisa membesar-besarkan penghematan). */
export const BYTE_MENTAH_PER_SAMPEL_MAKS = 64;
/** Jumlah ukuran waktu proses yang disimpan per detik (cukup untuk median, memori tetap kecil). */
export const MAKS_SAMPEL_WAKTU = 1000;
/** Batas jumlah sesi yang dilacak (biasanya hanya 1 sesi aktif). */
export const MAKS_SESI = 100;
/**
 * R3 (review 3.7a): laju sensor HP tertinggi yang diakui (Hz). Sampel `n` yang dihitung paling
 * banyak ceil(window_ms / 1000 × 200), supaya HP nakal tidak bisa membesar-besarkan angka L1.
 */
export const LAJU_SAMPEL_MAKS_HZ = 200;

export type JenisTolak = "acl" | "schema" | "rate";

/** Angka satu sesi dalam satu selang (biasanya 1 detik). */
export interface AngkaSelang {
  pesanMasuk: number;
  byteMasuk: number;
  pesanKeluar: number;
  sampel: number;
  byteMentah: number;
  barisDb: number;
  /** median waktu proses ingest (ms); 0 bila tidak ada pesan */
  waktuProsesP50: number;
  /** total penolakan sejak sesi mulai (D4), bukan per detik */
  ditolak: Record<JenisTolak, number>;
}

interface Hitungan {
  pesanMasuk: number;
  byteMasuk: number;
  pesanKeluar: number;
  sampel: number;
  byteMentah: number;
  barisDb: number;
  waktuProses: number[];
  ditolak: Record<JenisTolak, number>;
}

const baru = (): Hitungan => ({
  pesanMasuk: 0,
  byteMasuk: 0,
  pesanKeluar: 0,
  sampel: 0,
  byteMentah: 0,
  barisDb: 0,
  waktuProses: [],
  ditolak: { acl: 0, schema: 0, rate: 0 },
});

/**
 * R1 + T3 (review 3.7a/3.7b): metrik tidak boleh mengganggu jalur keamanan (broker dan ingest);
 * galat penghitung ditelan. Kehilangan satu angka metrik lebih baik daripada memutus, menggantung,
 * atau gagal memutus klien.
 */
export function hitungAman(fn: () => void): void {
  try {
    fn();
  } catch {
    // abaikan
  }
}

/**
 * Persentase pesan hilang satu perangkat (celah seq), 0–100 dengan dua desimal; null bila belum
 * ada pesan. Dipakai metrik kelas (agregator) dan daftar perangkat panel dosen (3.10, K-2).
 */
export function persenHilang(k: { diterima: number; hilang: number }): number | null {
  const dasar = k.diterima + k.hilang;
  if (dasar <= 0) return null;
  return Math.round(Math.min(100, Math.max(0, (k.hilang / dasar) * 100)) * 100) / 100;
}

/** Median sederhana; 0 untuk daftar kosong. */
export function median(nilai: readonly number[]): number {
  if (nilai.length === 0) return 0;
  const urut = [...nilai].sort((a, b) => a - b);
  const t = Math.floor(urut.length / 2);
  return urut.length % 2 === 1 ? urut[t]! : (urut[t - 1]! + urut[t]!) / 2;
}

export class Penghitung {
  private readonly sesi = new Map<string, Hitungan>();
  /** R4: sesi yang sudah dilupakan tidak dibuat ulang (mis. oleh siaran sesi_berakhir yang menyusul) */
  private readonly dilupakan = new Set<string>();

  private ambilAtauBuat(sesiId: string): Hitungan | null {
    if (this.dilupakan.has(sesiId)) return null;
    let h = this.sesi.get(sesiId);
    if (h) {
      // R4: urutan "terakhir dipakai": sesi yang masih ramai pindah ke ujung Map.
      this.sesi.delete(sesiId);
      this.sesi.set(sesiId, h);
      return h;
    }
    // Pengaman memori: bila penuh, sesi yang paling lama TIDAK dipakai dibuang.
    if (this.sesi.size >= MAKS_SESI) {
      const tertua = this.sesi.keys().next().value;
      if (tertua !== undefined) this.sesi.delete(tertua);
    }
    h = baru();
    this.sesi.set(sesiId, h);
    return h;
  }

  /** PUBLISH perangkat yang lolos ACL (sebelum ingest). */
  pesanMasuk(sesiId: string, byte: number): void {
    const h = this.ambilAtauBuat(sesiId);
    if (!h) return;
    h.pesanMasuk++;
    h.byteMasuk += byte;
  }

  /** Satu pesan diteruskan broker ke satu pelanggan. */
  pesanKeluar(sesiId: string): void {
    const h = this.ambilAtauBuat(sesiId);
    if (h) h.pesanKeluar++;
  }

  /** Satu penolakan (acl / skema / laju). */
  tolak(sesiId: string, jenis: JenisTolak): void {
    const h = this.ambilAtauBuat(sesiId);
    if (h) h.ditolak[jenis]++;
  }

  /** Waktu proses satu pesan di ingest (ms). */
  waktuProses(sesiId: string, ms: number): void {
    const h = this.ambilAtauBuat(sesiId);
    if (h && h.waktuProses.length < MAKS_SAMPEL_WAKTU) h.waktuProses.push(ms);
  }

  /**
   * Telemetri BARU yang sah (ingest hanya memanggil ini untuk seq > seq terbesar, R3).
   * `n` dibatasi menurut lebar jendela (R3), byte mentah dibatasi n × 64 (T7).
   */
  telemetri(sesiId: string, n: number, byteMentah: number, windowMs: number): void {
    const h = this.ambilAtauBuat(sesiId);
    if (!h) return;
    const nSah = Math.min(n, Math.ceil((windowMs / 1000) * LAJU_SAMPEL_MAKS_HZ));
    h.sampel += nSah;
    h.byteMentah += Math.min(byteMentah, nSah * BYTE_MENTAH_PER_SAMPEL_MAKS);
  }

  /** Baris jendela yang berhasil ditulis ke DB. */
  barisDb(sesiId: string, jumlah: number): void {
    const h = this.ambilAtauBuat(sesiId);
    if (h) h.barisDb += jumlah;
  }

  /**
   * Ambil angka selang ini lalu nol-kan angka per-selang. Total penolakan tetap (D4).
   * Sesi yang belum pernah tercatat → semua nol.
   */
  ambil(sesiId: string): AngkaSelang {
    const h = this.sesi.get(sesiId);
    if (!h) {
      return {
        pesanMasuk: 0,
        byteMasuk: 0,
        pesanKeluar: 0,
        sampel: 0,
        byteMentah: 0,
        barisDb: 0,
        waktuProsesP50: 0,
        ditolak: { acl: 0, schema: 0, rate: 0 },
      };
    }
    const hasil: AngkaSelang = {
      pesanMasuk: h.pesanMasuk,
      byteMasuk: h.byteMasuk,
      pesanKeluar: h.pesanKeluar,
      sampel: h.sampel,
      byteMentah: h.byteMentah,
      barisDb: h.barisDb,
      waktuProsesP50: median(h.waktuProses),
      ditolak: { ...h.ditolak },
    };
    // Nol-kan di tempat (urutan Map tetap), total ditolak dibiarkan.
    Object.assign(h, { ...baru(), ditolak: h.ditolak });
    return hasil;
  }

  /** Sesi selesai/dihapus: buang semua hitungannya. */
  lupakan(sesiId: string): void {
    this.sesi.delete(sesiId);
    // R4: ingat sesi ini supaya tidak tercatat ulang; daftarnya dibatasi MAKS_SESI (FIFO).
    this.dilupakan.add(sesiId);
    if (this.dilupakan.size > MAKS_SESI) {
      const tertua = this.dilupakan.values().next().value;
      if (tertua !== undefined) this.dilupakan.delete(tertua);
    }
  }

  /** Jumlah sesi yang dilacak (untuk tes). */
  get ukuran(): number {
    return this.sesi.size;
  }
}
