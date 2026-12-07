/**
 * Riwayat sesi untuk grafik panel dosen (tugas 3.9c, keputusan lead P5 + Q1–Q5).
 * Fungsi murni: menghitung rentang kotak waktu dan menyusun jawaban dari hasil query.
 *
 * - Rentang = sejak sesi dibuat sampai sesi selesai, atau sampai "sekarang" (jam server) bila
 *   sesi masih aktif. Waktu jendela memakai `diterima_pada` (jam server, B10).
 * - Jumlah kotak = ⌈lama / lebar⌉, paling sedikit 1, paling banyak MAKS_KOTAK_RIWAYAT.
 * - Semua kotak dikirim; kotak tanpa data diisi 0 dan latensi null (Q1).
 * - Waktu kotak dan tantangan dalam detik sejak awal sesi (Q2).
 * - Opsi A (tes kinerja): kotak yang sudah "stabil" disimpan di memori (CacheRiwayat), supaya
 *   permintaan berikutnya hanya menghitung kotak terbaru. Query DB bersifat sinkron dan menahan
 *   seluruh server (termasuk broker MQTT) selama berjalan.
 */
import { MAKS_KOTAK_RIWAYAT, type RiwayatJawaban } from "@iot/shared";
import type { BarisKotakRiwayat, BarisSesi, BarisTantangan, RentangRiwayat } from "../db/repositori.js";

/** Rentang kotak untuk sesi ini, atau null bila lebih dari MAKS_KOTAK_RIWAYAT kotak (→ 400). */
export function hitungRentang(sesi: BarisSesi, sekarang: number, bucketS: number): RentangRiwayat | null {
  const mulai = sesi.dibuat_pada;
  const ujung = sesi.status === "selesai" && sesi.selesai_pada !== null ? sesi.selesai_pada : sekarang;
  // Jam mundur (mis. jam laptop diubah) tidak boleh membuat rentang negatif.
  const akhir = Math.max(mulai, ujung);
  const lebarMs = bucketS * 1000;
  const jumlahKotak = Math.max(1, Math.ceil((akhir - mulai) / lebarMs));
  if (jumlahKotak > MAKS_KOTAK_RIWAYAT) return null;
  return { mulai, akhir, lebarMs, jumlahKotak };
}

const detikSejak = (mulai: number, t: number) => Math.max(0, Math.floor((t - mulai) / 1000));

/** Susun jawaban 200: kotak kosong diisi, latensi dibulatkan, tantangan dijadikan penanda. */
export function susunRiwayat(
  sesi: BarisSesi,
  rentang: RentangRiwayat,
  bucketS: RiwayatJawaban["bucket_s"],
  baris: readonly BarisKotakRiwayat[],
  tantangan: readonly BarisTantangan[],
): RiwayatJawaban {
  const perKotak = new Map(baris.map((b) => [b.kotak, b]));
  const buckets: RiwayatJawaban["buckets"] = [];
  for (let k = 0; k < rentang.jumlahKotak; k++) {
    const b = perKotak.get(k);
    buckets.push({
      t_s: k * bucketS,
      activities: {
        diam: b?.diam ?? 0,
        jalan: b?.jalan ?? 0,
        lari: b?.lari ?? 0,
        lompat: b?.lompat ?? 0,
        tidak_diketahui: b?.tidak_diketahui ?? 0,
      },
      devices: b?.perangkat ?? 0,
      steps: b?.langkah ?? 0,
      jumps: b?.lompatan ?? 0,
      msgs: b?.pesan ?? 0,
      bytes_raw: b?.bytes_mentah ?? 0,
      bytes_sent: b?.bytes_terkirim ?? 0,
      latency_ms_avg: b?.latensi_rata == null ? null : Math.round(b.latensi_rata),
    });
  }
  return {
    session_id: sesi.id,
    status: sesi.status,
    bucket_s: bucketS,
    start: rentang.mulai,
    end: rentang.akhir,
    buckets,
    challenges: tantangan.map((t) => {
      const start_s = detikSejak(rentang.mulai, t.mulai_pada);
      return {
        id: t.id,
        kind: t.jenis,
        target: t.target,
        start_s,
        end_s: Math.max(start_s, detikSejak(rentang.mulai, t.berakhir_pada)),
        status: t.status,
        success: t.berhasil === null ? null : t.berhasil === 1,
      };
    }),
  };
}

/**
 * Kotak dianggap stabil (tidak berubah lagi) bila sudah berakhir minimal 30 detik lalu. Ingest
 * menulis jendela ke DB tiap 1 detik (SELANG_FLUSH_MS) dengan `diterima_pada` = saat diterima,
 * jadi jendela untuk kotak yang sudah lama berakhir tidak akan datang lagi.
 */
export const JEDA_STABIL_MS = 30_000;

/** Paling banyak entri (sesi × lebar kotak) di memori; yang paling lama tidak dipakai dibuang. */
export const MAKS_ENTRI_CACHE = 32;

interface EntriCache {
  mulai: number;
  /** kotak 0 … stabil-1 tersimpan di `baris` (hanya kotak yang berisi data) */
  stabil: number;
  baris: BarisKotakRiwayat[];
}

/**
 * Simpanan hasil query riwayat per (sesi, lebar kotak). Yang disimpan hanya kotak stabil, dan
 * kotak terakhir rentang selalu dihitung ulang (ujungnya bisa bergeser). Data lama hanya berubah
 * bila HP dikeluarkan (jendelanya tidak lagi dihitung) atau sesi dihapus: pemanggil wajib
 * memanggil `lupakan(sesiId)` pada kedua kejadian itu.
 */
export class CacheRiwayat {
  private readonly entri = new Map<string, EntriCache>();
  /** `sekarang` terbesar yang pernah dilihat, untuk mengenali jam mundur (review 3.9c R2). */
  private kiniTerakhir = -Infinity;

  get ukuran(): number {
    return this.entri.size;
  }

  ambil(
    sesi: BarisSesi,
    rentang: RentangRiwayat,
    bucketS: number,
    sekarang: number,
    hitung: (r: RentangRiwayat, dari: number) => BarisKotakRiwayat[],
  ): BarisKotakRiwayat[] {
    // R2: jam server mundur → jendela baru bisa jatuh ke kotak yang sudah dianggap stabil.
    // Semua simpanan dibuang (sekali hitung ulang penuh). Batas: bila jam mundur lalu sudah
    // menyusul lagi sebelum ada permintaan riwayat, kejadian itu tidak terlihat di sini.
    // Acuan ikut pindah ke jam baru, supaya permintaan berikutnya memakai simpanan lagi.
    if (sekarang < this.kiniTerakhir) this.entri.clear();
    this.kiniTerakhir = sekarang;
    const kunci = `${sesi.id}:${bucketS}`;
    const lama = this.entri.get(kunci);
    const kotakTerakhir = rentang.jumlahKotak - 1;
    // Kotak tersimpan yang boleh dipakai: hanya yang bukan kotak terakhir rentang sekarang.
    const pakai = lama && lama.mulai === rentang.mulai ? Math.min(lama.stabil, kotakTerakhir) : 0;
    const segar = hitung(rentang, rentang.mulai + pakai * rentang.lebarMs);
    const hasil = [...(lama ? lama.baris.filter((b) => b.kotak < pakai) : []), ...segar];

    const stabil = Math.max(
      0,
      Math.min(kotakTerakhir, Math.floor((sekarang - JEDA_STABIL_MS - rentang.mulai) / rentang.lebarMs)),
    );
    this.entri.delete(kunci); // pindah ke ujung: urutan Map = urutan terakhir dipakai
    this.entri.set(kunci, { mulai: rentang.mulai, stabil, baris: hasil.filter((b) => b.kotak < stabil) });
    while (this.entri.size > MAKS_ENTRI_CACHE) {
      this.entri.delete(this.entri.keys().next().value!);
    }
    return hasil;
  }

  /** Hapus semua simpanan sesi ini (HP dikeluarkan, sesi dihapus). */
  lupakan(sesiId: string): void {
    for (const kunci of [...this.entri.keys()]) {
      if (kunci.startsWith(`${sesiId}:`)) this.entri.delete(kunci);
    }
  }
}
