/**
 * Ekspor CSV jendela aktivitas untuk analisis di kelas (tugas 3.9d, P6–P8 + Q1–Q5).
 *
 * - Tanpa nama, ID asli, platform, baterai, ts_perangkat, dan jam absolut. Perangkat diganti
 *   label `p01…pNN` yang dibagikan acak BARU setiap ekspor (lebar label mengikuti jumlah, Q2),
 *   hanya untuk perangkat yang punya data (Q3); HP dan virtual satu deret (Q4).
 * - `t_detik` = detik sejak sesi dibuat, 3 desimal (Q1), dari `diterima_pada` (jam server).
 * - RFC 4180: koma, titik desimal, baris diakhiri CRLF, UTF-8.
 * - Isi mengikuti foto awal: jendela yang masuk sesudah ekspor dimulai tidak ikut, dan HP yang
 *   dikeluarkan di tengah ekspor tetap ikut sampai file selesai.
 * - Query DB sinkron, jadi baris diambil per potongan dan server diberi giliran (setImmediate) di
 *   antara potongan, supaya broker MQTT tidak tertahan pada sesi besar.
 */
import { randomInt } from "node:crypto";
import { Readable } from "node:stream";
import type { BarisEkspor, PosisiEkspor, Repositori } from "../db/repositori.js";

export const KOLOM_EKSPOR = [
  "perangkat",
  "jenis",
  "t_detik",
  "seq",
  "aktivitas",
  "keyakinan",
  "langkah",
  "lompatan",
  "mag_rata",
  "mag_std",
  "frek_dominan",
  "puncak_g",
  "min_g",
  "bytes_mentah",
  "bytes_terkirim",
  "latensi_ms",
] as const;

/** Baris per potongan: ±10 ms query, jadi broker tidak tertahan lama. */
export const UKURAN_POTONGAN_EKSPOR = 5000;

/**
 * Unduhan yang tidak maju selama ini (klien berhenti membaca: tab macet, laptop tidur) diputus,
 * supaya kunci ekspor tidak tertahan selamanya (review keamanan 3.9d, temuan 1–2).
 */
export const BATAS_MACET_EKSPOR_MS = 120_000;

/** Detik untuk Retry-After saat ekspor lain sedang berjalan (Q5). */
export const TUNGGU_EKSPOR_S = 5;

export interface LabelPerangkat {
  label: string;
  jenis: string;
}

/**
 * Label acak untuk setiap perangkat: urutan diacak dengan Fisher–Yates + crypto.randomInt, lalu
 * diberi nomor p01, p02, … (paling sedikit 2 digit; p001 bila lebih dari 99 perangkat).
 */
export function buatLabel(
  perangkat: readonly { id: string; jenis: string }[],
  acak: (n: number) => number = randomInt,
): Map<string, LabelPerangkat> {
  const urutan = [...perangkat];
  for (let i = urutan.length - 1; i > 0; i--) {
    const j = acak(i + 1);
    [urutan[i], urutan[j]] = [urutan[j]!, urutan[i]!];
  }
  const lebar = Math.max(2, String(urutan.length).length);
  return new Map(
    urutan.map((p, i) => [p.id, { label: `p${String(i + 1).padStart(lebar, "0")}`, jenis: p.jenis }]),
  );
}

/** Satu sel RFC 4180: diapit tanda kutip bila memuat koma, kutip, atau baris baru. */
export function selCsv(nilai: string | number | null): string {
  if (nilai === null) return "";
  const teks = String(nilai);
  return /[",\r\n]/.test(teks) ? `"${teks.replace(/"/g, '""')}"` : teks;
}

const barisTeks = (sel: readonly (string | number | null)[]) => sel.map(selCsv).join(",") + "\r\n";

export const JUDUL_CSV = barisTeks(KOLOM_EKSPOR);

/** Satu baris CSV. Jam mundur tidak menghasilkan t_detik negatif. */
export function barisCsv(b: BarisEkspor, p: LabelPerangkat, mulaiSesi: number): string {
  const tDetik = (Math.max(0, b.diterima_pada - mulaiSesi) / 1000).toFixed(3);
  return barisTeks([
    p.label,
    p.jenis,
    tDetik,
    b.seq,
    b.aktivitas,
    b.keyakinan,
    b.langkah,
    b.lompatan,
    b.mag_rata,
    b.mag_std,
    b.frek_dominan,
    b.puncak_g,
    b.min_g,
    b.bytes_mentah,
    b.bytes_terkirim,
    b.latensi_ms,
  ]);
}

export interface OpsiEkspor {
  repo: Pick<Repositori, "potonganEkspor" | "ambilSesi">;
  sesiId: string;
  mulaiSesi: number;
  /** batas id dari foto awal */
  maks: number;
  label: ReadonlyMap<string, LabelPerangkat>;
  ukuran?: number;
  /** jeda antar potongan; bawaan setImmediate (memberi giliran I/O, termasuk broker MQTT) */
  jeda?: () => Promise<void>;
}

const giliran = () => new Promise<void>((selesai) => setImmediate(selesai));

/**
 * Teks CSV per potongan: judul dulu, lalu satu teks per potongan baris. Jendela perangkat yang
 * tidak punya label (dicabut sebelum foto, atau bergabung sesudahnya) dilewati. Bila sesi dihapus
 * di tengah ekspor, generator melempar galat: aliran diputus, jadi unduhan tampak gagal dan tidak
 * tampak utuh padahal terpotong (temuan tester 3.9d).
 */
export async function* potonganCsv(o: OpsiEkspor): AsyncGenerator<string> {
  const ukuran = o.ukuran ?? UKURAN_POTONGAN_EKSPOR;
  const jeda = o.jeda ?? giliran;
  yield JUDUL_CSV;
  let posisi: PosisiEkspor = { t: Number.MIN_SAFE_INTEGER, id: 0 };
  for (;;) {
    await jeda();
    if (!o.repo.ambilSesi(o.sesiId)) throw new Error("sesi dihapus selama ekspor");
    const baris = o.repo.potonganEkspor(o.sesiId, o.maks, posisi, ukuran);
    let teks = "";
    for (const b of baris) {
      const p = o.label.get(b.perangkat_id);
      if (p) teks += barisCsv(b, p, o.mulaiSesi);
    }
    if (teks) yield teks;
    if (baris.length < ukuran) return;
    const akhir = baris[baris.length - 1]!;
    posisi = { t: akhir.diterima_pada, id: akhir.id };
  }
}

/**
 * Aliran byte dari potongan teks, dengan pengawas: setiap kali potongan berikutnya diminta
 * pembaca, timer diulang. Bila `ms` lewat tanpa permintaan baru, aliran dihancurkan dengan galat
 * (respons terputus, jadi file yang belum lengkap tidak tampak utuh) dan event "close" terpicu.
 */
export function aliranDiawasi(sumber: AsyncIterable<string>, ms: number = BATAS_MACET_EKSPOR_MS): Readable {
  let timer: NodeJS.Timeout | undefined;
  const setel = () => {
    clearTimeout(timer);
    timer = setTimeout(() => aliran.destroy(new Error("unduhan ekspor macet")), ms);
    timer.unref();
  };
  async function* maju() {
    for await (const teks of sumber) {
      setel();
      yield teks;
    }
  }
  const aliran = Readable.from(maju(), { objectMode: false });
  setel();
  aliran.once("close", () => clearTimeout(timer));
  return aliran;
}
