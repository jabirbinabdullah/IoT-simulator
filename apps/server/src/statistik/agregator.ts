/**
 * Agregator (L3, tugas 3.7b): tiap 1 detik, untuk setiap sesi aktif, menyusun ringkasan kelas
 * dan metrik lapisan lalu menyiarkannya (QoS 0, retained).
 *
 *   ingest (keadaan per HP) ─┐
 *   perangkat.status (DB) ───┼──► susunStatistik ──► zod ──► kelas/{sesi}/statistik
 *   Penghitung (per detik) ──┴──► susunMetrik    ──► zod ──► kelas/{sesi}/metrik
 *
 * Aturan yang disetujui lead (arsitektur.md §8):
 * - T4: total, leaderboard, dan aktivitas HANYA dari keadaan server (ingest), bukan telemetri mentah.
 * - D1: online = status 'online' di DB (bukan 'latar', bukan daftar peristiwa).
 * - D2: leaderboard = total langkah, 5 teratas; nilai sama → peringkat sama.
 * - D3: aktivitas = HP 'online' dengan telemetri ≤ 10 dtk terakhir.
 * - D4: jumlah ditolak dan `late` = total sejak sesi mulai.
 * - T7: latensi kelas = p50/p95 dari MEDIAN per perangkat (HP yang memalsukan jam hanya merusak
 *        angkanya sendiri); U1: persentase hilang per HP dibatasi 0–100 %, nilai kelas = median.
 * - 3.8b: tiap putaran, mesin tantangan diperiksa (semua_diam/waktu habis) SEBELUM statistik
 *   disusun, jadi tantangan yang baru berakhir langsung tampil `null` (K3). challenge, leaderboard
 *   tantangan (K2) dan rules_fired (K7) dibaca dari mesin; nama leaderboard dibangun ulang tiap
 *   detik dari HP asli yang belum dicabut (S3), jadi nama hasil ganti nama langsung tampil.
 * - Perangkat virtual (3.9b): hanya di online.virtual dan angka lalu lintas (Penghitung); keadaan
 *   per perangkat dan nama hanya dari HP asli, jadi activities/total/leaderboard/latensi tanpa virtual.
 */
import {
  AKTIVITAS,
  skemaMetrik,
  skemaStatistik,
  topikSesi,
  VERSI_SKEMA,
  type Aktivitas,
  type Metrik,
  type Statistik,
} from "@iot/shared";
import type { Aksi, MesinTantangan } from "../aturan/mesin-tantangan.js";
import type { Repositori } from "../db/repositori.js";
import type { KeadaanPerangkat, LayananIngest } from "../ingest/layanan-ingest.js";
import { median, type Penghitung } from "./penghitung.js";

/** Selang siaran statistik/metrik. */
export const SELANG_AGREGASI_MS = 1000;
/** D3: telemetri lebih tua dari ini tidak dihitung di `activities`. */
export const BATAS_AKTIVITAS_MS = 10_000;
/** D2: jumlah entri leaderboard. */
export const MAKS_LEADERBOARD = 5;
/** Log galat agregasi paling banyak 1× per menit. */
const SELANG_LOG_MS = 60_000;

export interface OpsiAgregator {
  repo: Repositori;
  jam: () => number;
  ingest: LayananIngest;
  penghitung: Penghitung;
  /** publish server (QoS 0, retained) */
  terbitkan: (topik: string, isi: unknown) => void;
  /** jumlah klien MQTT tersambung di sesi ini (HP + monitor) */
  jumlahKlienSesi: (sesiId: string) => number;
  padaGalat?: (galat: unknown, konteks: string) => void;
  /** mesin tantangan (3.8b); opsional supaya tes lama tetap sederhana */
  tantangan?: MesinTantangan;
  /** menjalankan aksi dari mesin (siaran, perintah, DB); dipanggil sebelum statistik disusun */
  padaAksi?: (aksi: Aksi[]) => void;
}

/** Persentil nearest-rank (p dalam 0–100); null untuk daftar kosong. */
export function persentil(nilai: readonly number[], p: number): number | null {
  if (nilai.length === 0) return null;
  const urut = [...nilai].sort((a, b) => a - b);
  const i = Math.min(urut.length - 1, Math.max(0, Math.ceil((p / 100) * urut.length) - 1));
  return urut[i]!;
}

/** Bulatkan ke 2 desimal supaya pesan tetap ringkas. */
const bulat = (x: number): number => Math.round(x * 100) / 100;

export class Agregator {
  private timer: NodeJS.Timeout | null = null;
  /** waktu agregasi terakhir per sesi, untuk mengubah hitungan jadi "per detik" */
  private readonly terakhir = new Map<string, number>();
  private logTerakhir = -Infinity;

  constructor(private readonly opsi: OpsiAgregator) {}

  /** D6: pulihkan total per perangkat dari DB untuk semua sesi aktif (sekali saat menyala). */
  pulihkan(): void {
    try {
      for (const sesi of this.opsi.repo.daftarSesiAktif()) {
        this.opsi.ingest.pulihkanTotal(sesi.id, this.opsi.repo.totalPerPerangkat(sesi.id));
      }
    } catch (galat) {
      this.opsi.padaGalat?.(galat, "pulihkan total statistik gagal");
    }
  }

  mulai(): void {
    if (this.timer) return;
    const t = setInterval(() => this.tick(), SELANG_AGREGASI_MS);
    t.unref();
    this.timer = t;
  }

  berhenti(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Satu putaran agregasi (dipanggil timer; tes memanggilnya langsung). */
  tick(): void {
    let sesiAktif;
    try {
      sesiAktif = this.opsi.repo.daftarSesiAktif();
    } catch (galat) {
      this.lapor(galat, "baca sesi aktif gagal");
      return;
    }
    const aktif = new Set<string>();
    for (const sesi of sesiAktif) {
      aktif.add(sesi.id);
      try {
        this.siarkan(sesi.id);
      } catch (galat) {
        // Satu sesi bermasalah tidak menghentikan sesi lain atau timer.
        this.lapor(galat, "agregasi statistik gagal");
      }
    }
    for (const id of this.terakhir.keys()) if (!aktif.has(id)) this.terakhir.delete(id);
  }

  private siarkan(sesiId: string): void {
    const kini = this.opsi.jam();
    const sebelum = this.terakhir.get(sesiId);
    this.terakhir.set(sesiId, kini);
    // Hitungan dibagi lama selang sebenarnya; selang pertama/aneh dianggap 1 detik.
    const detik = sebelum === undefined || kini <= sebelum ? 1 : (kini - sebelum) / 1000;

    // Hanya HP asli yang belum dicabut (K8, S3): nama dibangun ulang tiap putaran.
    const nama = new Map<string, string>();
    for (const p of this.opsi.repo.namaPerangkatSesi(sesiId)) {
      if (p.jenis === "hp") nama.set(p.id, p.nama_panggilan);
    }
    const keadaan: [string, Readonly<KeadaanPerangkat>][] = [];
    for (const [id, k] of this.opsi.ingest.keadaanSesi(sesiId)) if (nama.has(id)) keadaan.push([id, k]);

    const statistik = this.susunStatistik(sesiId, kini, keadaan, nama);
    this.periksaTantangan(sesiId, statistik, nama);
    const metrik = this.susunMetrik(sesiId, kini, detik, keadaan, statistik);

    // Pesan server juga dicek skema, supaya klien tidak pernah menerima bentuk yang salah.
    const s = skemaStatistik.safeParse(statistik);
    if (s.success) this.opsi.terbitkan(topikSesi(sesiId, "statistik"), s.data);
    else this.lapor(s.error, "statistik tidak sesuai skema");
    const m = skemaMetrik.safeParse(metrik);
    if (m.success) this.opsi.terbitkan(topikSesi(sesiId, "metrik"), m.data);
    else this.lapor(m.error, "metrik tidak sesuai skema");
  }

  /**
   * 3.8b: periksa aturan tantangan (K4 + waktu habis) memakai angka kelas putaran ini, jalankan
   * aksinya, lalu isi challenge + leaderboard tantangan. Galat di sini tidak menghentikan siaran
   * statistik biasa (statistik tetap terbit dengan challenge null / leaderboard biasa).
   */
  private periksaTantangan(sesiId: string, statistik: Statistik, nama: ReadonlyMap<string, string>): void {
    const mesin = this.opsi.tantangan;
    if (!mesin) return;
    try {
      const aksi = mesin.periksa(sesiId, { online: statistik.online.hp, diam: statistik.activities.diam });
      if (aksi.length > 0) this.opsi.padaAksi?.(aksi);
    } catch (galat) {
      this.lapor(galat, "periksa tantangan gagal");
    }
    try {
      statistik.challenge = mesin.ringkasan(sesiId);
      const papan = mesin.leaderboard(sesiId, nama, MAKS_LEADERBOARD);
      if (papan) statistik.leaderboard = papan;
    } catch (galat) {
      statistik.challenge = null;
      this.lapor(galat, "ringkasan tantangan gagal");
    }
  }

  private susunStatistik(
    sesiId: string,
    kini: number,
    keadaan: readonly [string, Readonly<KeadaanPerangkat>][],
    nama: ReadonlyMap<string, string>,
  ): Statistik {
    const activities = Object.fromEntries(AKTIVITAS.map((a) => [a, 0])) as Record<Aktivitas, number>;
    let totalLangkah = 0;
    let totalLompatan = 0;
    const papan: { nickname: string; value: number }[] = [];
    for (const [id, k] of keadaan) {
      totalLangkah += k.langkahTotal;
      totalLompatan += k.lompatanTotal;
      // D3: hanya HP online dengan telemetri segar.
      if (
        k.status === "online" &&
        k.aktivitasTerakhir !== null &&
        k.telemetriTerakhir !== null &&
        kini - k.telemetriTerakhir <= BATAS_AKTIVITAS_MS
      ) {
        activities[k.aktivitasTerakhir]++;
      }
      const n = nama.get(id);
      if (n !== undefined && k.langkahTotal > 0) papan.push({ nickname: n, value: k.langkahTotal });
    }

    // D2: urut nilai turun, nama naik (urutan tetap); nilai sama → peringkat sama (1, 1, 3).
    papan.sort((a, b) => b.value - a.value || a.nickname.localeCompare(b.nickname));
    const leaderboard: Statistik["leaderboard"] = [];
    for (let i = 0; i < Math.min(MAKS_LEADERBOARD, papan.length); i++) {
      const e = papan[i]!;
      const rank = i > 0 && papan[i - 1]!.value === e.value ? leaderboard[i - 1]!.rank : i + 1;
      leaderboard.push({ nickname: e.nickname, value: e.value, rank });
    }

    return {
      v: VERSI_SKEMA,
      ts: kini,
      online: { hp: this.opsi.repo.hitungOnline(sesiId, "hp"), virtual: this.opsi.repo.hitungOnline(sesiId, "virtual") },
      activities,
      total_steps: totalLangkah,
      total_jumps: totalLompatan,
      challenge: null,
      leaderboard,
    };
  }

  private susunMetrik(
    sesiId: string,
    kini: number,
    detik: number,
    keadaan: readonly [string, Readonly<KeadaanPerangkat>][],
    statistik: Statistik,
  ): Metrik {
    const a = this.opsi.penghitung.ambil(sesiId);
    const latensiPerangkat: number[] = [];
    const hilangPerangkat: number[] = [];
    let terlambat = 0;
    for (const [, k] of keadaan) {
      terlambat += k.terlambat;
      if (k.latensiRiwayat.length > 0) latensiPerangkat.push(median(k.latensiRiwayat));
      const dasar = k.diterima + k.hilang;
      if (dasar > 0) hilangPerangkat.push(Math.min(100, Math.max(0, (k.hilang / dasar) * 100)));
    }
    const p50 = persentil(latensiPerangkat, 50);
    const p95 = persentil(latensiPerangkat, 95);
    const perDetik = (x: number) => bulat(x / detik);

    return {
      v: VERSI_SKEMA,
      ts: kini,
      l1: {
        devices: statistik.online.hp + statistik.online.virtual,
        samples_per_s: perDetik(a.sampel),
        bytes_raw_per_s: perDetik(a.byteMentah),
      },
      l2: {
        msgs_in_per_s: perDetik(a.pesanMasuk),
        bytes_in_per_s: perDetik(a.byteMasuk),
        msgs_out_per_s: perDetik(a.pesanKeluar),
        rejected: a.ditolak,
        loss_pct: bulat(median(hilangPerangkat)),
        late: terlambat,
      },
      l3: {
        proc_ms_p50: bulat(a.waktuProsesP50),
        db_rows_per_s: perDetik(a.barisDb),
        rules_fired: this.opsi.tantangan?.rulesFired(sesiId) ?? 0,
      },
      l4: {
        subscribers: this.opsi.jumlahKlienSesi(sesiId),
        latency_ms_p50: p50 === null ? null : bulat(p50),
        latency_ms_p95: p95 === null ? null : bulat(p95),
      },
    };
  }

  /** Log galat paling banyak 1× per menit (jam server), supaya timer 1 dtk tidak membanjiri log. */
  private lapor(galat: unknown, konteks: string): void {
    const kini = this.opsi.jam();
    if (kini - this.logTerakhir < SELANG_LOG_MS && kini >= this.logTerakhir) return;
    this.logTerakhir = kini;
    this.opsi.padaGalat?.(galat, konteks);
  }
}
