-- Migrasi 003: nama milik perangkat yang sudah dicabut tidak lagi mengunci nama itu
-- (disetujui lead project, 01-12-2026, review ulang keamanan 3.2 R2).
--
-- Masalah: si iseng join lebih dulu sebagai "Budi", lalu dikeluarkan dosen. Barisnya tetap ada
-- (untuk riwayat), dan dua aturan UNIQUE membuat Budi asli tetap tidak bisa memakai "Budi".
-- Perbaikan:
--   1. UNIQUE (sesi_id, nama_panggilan) bawaan migrasi 001 dibuang. Aturan ini bagian definisi
--      tabel, jadi tabel dibangun ulang (prosedur 12 langkah SQLite; foreign key dimatikan
--      sementara oleh db/basisdata.ts, sehingga data anak tidak ikut terhapus).
--   2. UNIQUE kerangka hanya berlaku untuk perangkat yang belum dicabut (indeks parsial).
--      Nama mentah yang sama pasti berkerangka sama, jadi aturan 1 tidak dibutuhkan lagi.

CREATE TABLE perangkat_baru (
  id                 TEXT PRIMARY KEY,                  -- 12 karakter [a-z0-9] acak
  sesi_id            TEXT NOT NULL REFERENCES sesi(id) ON DELETE CASCADE,
  nama_panggilan     TEXT NOT NULL CHECK (length(nama_panggilan) BETWEEN 2 AND 20),
  jenis              TEXT NOT NULL CHECK (jenis IN ('hp','virtual')),
  platform           TEXT NOT NULL CHECK (platform IN ('android','ios','lainnya','sim')),
  token_hash         TEXT NOT NULL,                     -- SHA-256(token), token asli tak disimpan
  bergabung_pada     INTEGER NOT NULL,
  terakhir_terlihat  INTEGER,
  status             TEXT NOT NULL DEFAULT 'offline' CHECK (status IN ('online','offline','latar')),
  dicabut_pada       INTEGER,                           -- diisi saat dosen mengeluarkan perangkat
  nama_kerangka      TEXT NOT NULL DEFAULT ''           -- keamanan/nama.ts kerangkaNama (migrasi 002)
);

INSERT INTO perangkat_baru (id, sesi_id, nama_panggilan, jenis, platform, token_hash,
                            bergabung_pada, terakhir_terlihat, status, dicabut_pada, nama_kerangka)
SELECT id, sesi_id, nama_panggilan, jenis, platform, token_hash,
       bergabung_pada, terakhir_terlihat, status, dicabut_pada, nama_kerangka
FROM perangkat;

DROP TABLE perangkat;   -- indeks migrasi 002 ikut terhapus
ALTER TABLE perangkat_baru RENAME TO perangkat;

CREATE INDEX idx_perangkat_sesi ON perangkat (sesi_id);
CREATE UNIQUE INDEX perangkat_sesi_kerangka_aktif
  ON perangkat (sesi_id, nama_kerangka) WHERE dicabut_pada IS NULL;
