/**
 * Membuka database SQLite dan menjalankan migrasi.
 *
 * - Mode WAL: server menulis sambil panel dosen/ekspor membaca, tanpa saling menunggu.
 * - foreign_keys ON: menghapus sesi ikut menghapus seluruh datanya (ON DELETE CASCADE).
 * - Migrasi = file NNN_nama.sql di folder migrasi/. Nomor migrasi terakhir yang sudah
 *   dijalankan disimpan di PRAGMA user_version, jadi tiap file hanya dijalankan sekali.
 */
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";

export type BasisData = Database.Database;

const FOLDER_MIGRASI = fileURLToPath(new URL("./migrasi/", import.meta.url));
const POLA_FILE_MIGRASI = /^(\d{3})_[a-z0-9_]+\.sql$/;

export interface Migrasi {
  nomor: number;
  nama: string;
  sql: string;
}

/** Daftar migrasi di folder, urut menurut nomor. Nomor wajib 1, 2, 3, … tanpa celah. */
export function bacaMigrasi(folder = FOLDER_MIGRASI): Migrasi[] {
  const daftar = readdirSync(folder)
    .map((nama) => ({ nama, cocok: POLA_FILE_MIGRASI.exec(nama) }))
    .filter((x): x is { nama: string; cocok: RegExpExecArray } => x.cocok !== null)
    .map(({ nama, cocok }) => ({
      nomor: Number(cocok[1]),
      nama,
      sql: readFileSync(join(folder, nama), "utf8"),
    }))
    .sort((a, b) => a.nomor - b.nomor);
  daftar.forEach((m, i) => {
    if (m.nomor !== i + 1) {
      throw new Error(`Nomor migrasi harus berurutan mulai 001; ditemukan ${m.nama}`);
    }
  });
  return daftar;
}

/** Jalankan migrasi yang belum pernah dijalankan. Mengembalikan nama file yang baru dijalankan. */
export function jalankanMigrasi(db: BasisData, daftar: Migrasi[] = bacaMigrasi()): string[] {
  const versiSekarang = db.pragma("user_version", { simple: true }) as number;
  const terakhir = daftar.at(-1)?.nomor ?? 0;
  if (versiSekarang > terakhir) {
    throw new Error(
      `Database berversi ${versiSekarang}, lebih baru dari kode (${terakhir}). Perbarui kode server.`,
    );
  }
  const dijalankan: string[] = [];
  const tertunda = daftar.filter((m) => m.nomor > versiSekarang);
  if (tertunda.length === 0) return dijalankan;

  // Prosedur resmi SQLite untuk mengubah tabel (https://sqlite.org/lang_altertable.html):
  // foreign key dimatikan selama migrasi, supaya membangun ulang tabel (DROP lalu RENAME) tidak
  // memicu ON DELETE CASCADE ke tabel anak. PRAGMA ini harus di luar transaksi. Sebelum tiap
  // transaksi selesai, foreign_key_check memastikan tidak ada rujukan yang rusak.
  const fkSemula = db.pragma("foreign_keys", { simple: true }) as number;
  db.pragma("foreign_keys = OFF");
  // Di dalam transaksi yang sudah terbuka, PRAGMA di atas diam-diam diabaikan, dan DROP TABLE
  // akan menghapus data anak lewat CASCADE. Lebih baik gagal keras (review 3.2, R2-a).
  if (db.inTransaction || db.pragma("foreign_keys", { simple: true }) !== 0) {
    db.pragma(`foreign_keys = ${fkSemula ? "ON" : "OFF"}`);
    throw new Error("Migrasi tidak boleh dijalankan di dalam transaksi (foreign key tidak bisa dimatikan)");
  }
  try {
    for (const m of tertunda) {
      // Satu migrasi = satu transaksi: kalau gagal di tengah, database tidak setengah jadi.
      db.transaction(() => {
        db.exec(m.sql);
        const rusak = db.pragma("foreign_key_check") as unknown[];
        if (rusak.length > 0) {
          throw new Error(`Migrasi ${m.nama} merusak ${rusak.length} rujukan foreign key`);
        }
        db.pragma(`user_version = ${m.nomor}`);
      })();
      dijalankan.push(m.nama);
    }
  } finally {
    db.pragma(`foreign_keys = ${fkSemula ? "ON" : "OFF"}`);
  }
  return dijalankan;
}

/**
 * Buka database di `lokasi` (atau ":memory:" untuk tes), atur PRAGMA, lalu migrasi.
 * Folder induk dibuat otomatis bila belum ada.
 */
export function bukaBasisData(lokasi: string): BasisData {
  const diMemori = lokasi === ":memory:";
  if (!diMemori) mkdirSync(dirname(lokasi), { recursive: true });
  const db = new Database(lokasi);
  try {
    if (!diMemori) db.pragma("journal_mode = WAL");
    db.pragma("foreign_keys = ON");
    // tunggu sebentar bila file sedang dikunci (mis. dibuka DB Browser), jangan langsung gagal
    db.pragma("busy_timeout = 5000");
    jalankanMigrasi(db);
    return db;
  } catch (galat) {
    db.close();
    throw galat;
  }
}

const MS_PER_HARI = 86_400_000;

/**
 * Retensi: hapus sesi berstatus `selesai` yang berakhir lebih dari `hari` hari lalu,
 * beserta seluruh datanya (CASCADE). Sesi yang masih aktif tidak pernah dihapus.
 * Mengembalikan jumlah sesi yang dihapus.
 */
export function hapusSesiKedaluwarsa(db: BasisData, sekarang: number, hari: number): number {
  const batas = sekarang - hari * MS_PER_HARI;
  return db
    .prepare("DELETE FROM sesi WHERE status = 'selesai' AND selesai_pada < ?")
    .run(batas).changes;
}
