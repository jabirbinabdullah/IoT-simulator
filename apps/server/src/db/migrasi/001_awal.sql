-- Migrasi 001: skema awal (disetujui lead project, Fase 1, 30-11-2026).
-- Disalin apa adanya dari docs/skema-database.md. PRAGMA journal_mode dan foreign_keys
-- dijalankan oleh db/basisdata.ts, karena journal_mode tidak boleh diubah di dalam
-- transaksi migrasi.

CREATE TABLE sesi (
  id            TEXT PRIMARY KEY,                       -- 12 karakter [a-z0-9] acak
  kode          TEXT NOT NULL UNIQUE,                   -- kode join 6 karakter
  judul         TEXT NOT NULL CHECK (length(judul) BETWEEN 1 AND 80),
  status        TEXT NOT NULL DEFAULT 'aktif' CHECK (status IN ('aktif','selesai')),
  dibuat_pada   INTEGER NOT NULL,
  selesai_pada  INTEGER
);

CREATE TABLE perangkat (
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
  UNIQUE (sesi_id, nama_panggilan)
);

CREATE TABLE jendela_aktivitas (
  id              INTEGER PRIMARY KEY,
  sesi_id         TEXT NOT NULL REFERENCES sesi(id) ON DELETE CASCADE,
  perangkat_id    TEXT NOT NULL REFERENCES perangkat(id) ON DELETE CASCADE,
  seq             INTEGER NOT NULL,
  ts_perangkat    INTEGER NOT NULL,
  diterima_pada   INTEGER NOT NULL,
  aktivitas       TEXT NOT NULL CHECK (aktivitas IN ('diam','jalan','lari','lompat','tidak_diketahui')),
  keyakinan       REAL NOT NULL,
  langkah         INTEGER NOT NULL,
  lompatan        INTEGER NOT NULL,
  mag_rata        REAL NOT NULL,
  mag_std         REAL NOT NULL,
  frek_dominan    REAL NOT NULL,
  puncak_g        REAL NOT NULL,
  min_g           REAL NOT NULL,
  baterai         REAL,
  bytes_mentah    INTEGER NOT NULL,
  bytes_terkirim  INTEGER NOT NULL,
  latensi_ms      INTEGER
);
CREATE INDEX idx_jendela_sesi_waktu      ON jendela_aktivitas (sesi_id, diterima_pada);
CREATE INDEX idx_jendela_perangkat_waktu ON jendela_aktivitas (perangkat_id, diterima_pada);

CREATE TABLE tantangan (
  id             TEXT PRIMARY KEY,
  sesi_id        TEXT NOT NULL REFERENCES sesi(id) ON DELETE CASCADE,
  jenis          TEXT NOT NULL CHECK (jenis IN ('lompat_n','langkah_n','semua_diam')),
  target         INTEGER NOT NULL CHECK (target BETWEEN 1 AND 200),
  mulai_pada     INTEGER NOT NULL,
  berakhir_pada  INTEGER NOT NULL,
  status         TEXT NOT NULL DEFAULT 'berjalan' CHECK (status IN ('berjalan','selesai','batal')),
  berhasil       INTEGER                                -- 0/1, hanya untuk semua_diam
);
CREATE INDEX idx_tantangan_sesi ON tantangan (sesi_id, mulai_pada);

CREATE TABLE hasil_tantangan (
  tantangan_id  TEXT NOT NULL REFERENCES tantangan(id) ON DELETE CASCADE,
  perangkat_id  TEXT NOT NULL REFERENCES perangkat(id) ON DELETE CASCADE,
  progres       INTEGER NOT NULL DEFAULT 0,
  selesai_pada  INTEGER,
  peringkat     INTEGER,
  PRIMARY KEY (tantangan_id, perangkat_id)
);

CREATE TABLE peristiwa (
  id            INTEGER PRIMARY KEY,
  sesi_id       TEXT NOT NULL REFERENCES sesi(id) ON DELETE CASCADE,
  perangkat_id  TEXT REFERENCES perangkat(id) ON DELETE SET NULL,
  waktu         INTEGER NOT NULL,
  jenis         TEXT NOT NULL CHECK (jenis IN (
                  'gabung','online','offline','latar','dikeluarkan',
                  'tolak_acl','tolak_skema','tolak_rate','tolak_auth',
                  'tantangan_mulai','tantangan_selesai','perintah','sesi_berakhir')),
  detail        TEXT                                    -- JSON kecil, tanpa data pribadi
);
CREATE INDEX idx_peristiwa_sesi_waktu ON peristiwa (sesi_id, waktu);
