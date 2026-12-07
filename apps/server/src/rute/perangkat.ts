/**
 * Daftar perangkat untuk panel dosen (tugas 3.9e, P9 + keputusan lead Q1–Q5).
 *
 *   tabel perangkat (DB)  ──┐
 *                           ├─► susunDaftarPerangkat() ─► 200 JSON (daftar putih kolom)
 *   keadaan ingest (memori) ┘
 *
 * - Q1: HP dan virtual aktif dalam satu daftar, dibedakan `kind`.
 * - Q2: HP yang dikeluarkan tetap tampil (`removed_at`); virtual yang dihapus tidak.
 * - Q3: angka langsung dari memori ingest; null bila tidak ada (dikeluarkan, sesi selesai,
 *   restart). Baterai (C13) dan token_hash TIDAK PERNAH ikut: jawaban disusun dari daftar putih.
 * - Q4: urut waktu bergabung (urutan query repo), tanpa paging.
 * - Q5: sesi selesai boleh dibaca; semua perangkat tampil offline.
 */
import type { DaftarPerangkatJawaban } from "@iot/shared";
import type { BarisPerangkat, BarisSesi } from "../db/repositori.js";
import type { KeadaanPerangkat } from "../ingest/layanan-ingest.js";
import { median } from "../statistik/penghitung.js";

type PerangkatDosen = DaftarPerangkatJawaban["devices"][number];

/** Dua desimal, sama dengan pembulatan metrik (agregator). */
const bulat2 = (x: number): number => Math.round(x * 100) / 100;

/** Persentase hilang 0–100 dari celah seq; null bila belum ada pesan sama sekali. */
export function persenHilang(k: Pick<KeadaanPerangkat, "diterima" | "hilang">): number | null {
  const dasar = k.diterima + k.hilang;
  if (dasar <= 0) return null;
  return bulat2(Math.min(100, Math.max(0, (k.hilang / dasar) * 100)));
}

export function susunDaftarPerangkat(
  sesi: BarisSesi,
  baris: readonly BarisPerangkat[],
  keadaan: (perangkatId: string) => Readonly<KeadaanPerangkat> | undefined,
): DaftarPerangkatJawaban {
  const counts = { hp: 0, hp_online: 0, hp_removed: 0, virtual: 0, virtual_online: 0 };
  const devices: PerangkatDosen[] = [];
  for (const b of baris) {
    const dicabut = b.dicabut_pada !== null;
    // Q2: virtual yang sudah dihapus (bisa sampai 3000 baris) tidak ditampilkan.
    if (b.jenis === "virtual" && dicabut) continue;
    // Q5 + Q2: sesi selesai atau HP dikeluarkan → selalu offline, apa pun isi kolom DB.
    const status = sesi.status !== "aktif" || dicabut ? "offline" : b.status;
    // Memori hanya dipakai bila milik sesi ini dan perangkatnya belum dikeluarkan.
    const k0 = dicabut || sesi.status !== "aktif" ? undefined : keadaan(b.id);
    const k = k0 && k0.sesiId === sesi.id ? k0 : undefined;
    if (b.jenis === "hp") {
      if (dicabut) counts.hp_removed++;
      else {
        counts.hp++;
        if (status !== "offline") counts.hp_online++;
      }
    } else {
      counts.virtual++;
      if (status !== "offline") counts.virtual_online++;
    }
    // Daftar putih: setiap kolom ditulis satu per satu (token_hash, kerangka tidak pernah ikut).
    devices.push({
      device_id: b.id,
      nickname: b.nama_panggilan,
      kind: b.jenis,
      platform: b.platform,
      status,
      joined_at: b.bergabung_pada,
      last_seen: b.terakhir_terlihat,
      removed_at: b.dicabut_pada,
      activity: k?.aktivitasTerakhir ?? null,
      steps: k ? k.langkahTotal : null,
      jumps: k ? k.lompatanTotal : null,
      loss_pct: k ? persenHilang(k) : null,
      latency_ms: k && k.latensiRiwayat.length > 0 ? Math.round(median(k.latensiRiwayat)) : null,
    });
  }
  return { session_id: sesi.id, status: sesi.status, counts, devices };
}
