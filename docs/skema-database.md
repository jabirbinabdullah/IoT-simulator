# Skema Database (SQLite)

> Status: **Disetujui lead project (Fase 1, 30-11-2026)**
> Di Fase 3, DDL di bawah menjadi migrasi pertama `apps/server/src/db/migrasi/001_awal.sql`.

## Prinsip

- **Satu file** `data/kelas.sqlite` di laptop dosen (masuk `.gitignore`), mode **WAL** agar baca
  dan tulis bisa berjalan bersamaan.
- **Yang disimpan hanya ringkasan edge**, tidak pernah data sensor mentah.
- **Tanpa data pribadi**: tidak ada NIM, email, atau nama asli; hanya nama panggilan.
- Semua data milik satu **sesi** (satu pertemuan kuliah). Menghapus sesi akan menghapus
  seluruh datanya (`ON DELETE CASCADE`).
- **Retensi**: sesi yang selesai lebih dari `RETENTION_DAYS` hari (bawaan 7) dihapus otomatis
  saat server dinyalakan.
- Waktu disimpan sebagai **INTEGER milidetik epoch**.
- Query selalu memakai *prepared statement*; tidak ada SQL yang disusun dari string.

## ERD

```mermaid
erDiagram
  sesi ||--o{ perangkat : "punya"
  sesi ||--o{ jendela_aktivitas : "punya"
  sesi ||--o{ tantangan : "punya"
  sesi ||--o{ peristiwa : "mencatat"
  perangkat ||--o{ jendela_aktivitas : "mengirim"
  perangkat ||--o{ hasil_tantangan : "meraih"
  tantangan ||--o{ hasil_tantangan : "punya"
  perangkat |o--o{ peristiwa : "terkait"

  sesi {
    TEXT id PK
    TEXT kode UK "6 karakter, untuk join"
    TEXT judul
    TEXT status "aktif | selesai"
    INTEGER dibuat_pada
    INTEGER selesai_pada
  }
  perangkat {
    TEXT id PK
    TEXT sesi_id FK
    TEXT nama_panggilan
    TEXT jenis "hp | virtual"
    TEXT platform "android | ios | lainnya | sim"
    TEXT token_hash "SHA-256 hex"
    INTEGER bergabung_pada
    INTEGER terakhir_terlihat
    TEXT status "online | offline | latar"
    INTEGER dicabut_pada "null = aktif"
  }
  jendela_aktivitas {
    INTEGER id PK
    TEXT sesi_id FK
    TEXT perangkat_id FK
    INTEGER seq
    INTEGER ts_perangkat
    INTEGER diterima_pada
    TEXT aktivitas
    REAL keyakinan
    INTEGER langkah
    INTEGER lompatan
    REAL mag_rata
    REAL mag_std
    REAL frek_dominan
    REAL puncak_g
    REAL min_g
    REAL baterai
    INTEGER bytes_mentah
    INTEGER bytes_terkirim
    INTEGER latensi_ms
  }
  tantangan {
    TEXT id PK
    TEXT sesi_id FK
    TEXT jenis "lompat_n | langkah_n | semua_diam"
    INTEGER target
    INTEGER mulai_pada
    INTEGER berakhir_pada
    TEXT status "berjalan | selesai | batal"
    INTEGER berhasil "untuk tantangan kolektif"
  }
  hasil_tantangan {
    TEXT tantangan_id PK, FK
    TEXT perangkat_id PK, FK
    INTEGER progres
    INTEGER selesai_pada
    INTEGER peringkat
  }
  peristiwa {
    INTEGER id PK
    TEXT sesi_id FK
    TEXT perangkat_id FK "boleh null"
    INTEGER waktu
    TEXT jenis
    TEXT detail "JSON"
  }
```

Nama tabel dan kolom memakai bahasa Indonesia agar mudah dibaca mahasiswa saat membuka database
di kelas (mis. dengan *DB Browser for SQLite*).

## DDL

```sql
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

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
```

### Migrasi 002: kerangka nama (review keamanan 3.2, disetujui 01-12-2026)

Keunikan nama dalam satu sesi dicek pada **kerangka** nama (arsitektur.md B4), bukan pada
nama mentah, supaya "Budi", "Budı", dan "Bu-di" tidak bisa dipakai bersamaan. Kerangka
dihitung oleh repositori (`kerangkaNama` di `keamanan/nama.ts`), lalu UNIQUE di DB menjaga
dari dua join yang hampir bersamaan. Nama yang tampil tetap `nama_panggilan` apa adanya.

```sql
ALTER TABLE perangkat ADD COLUMN nama_kerangka TEXT NOT NULL DEFAULT '';
UPDATE perangkat SET nama_kerangka = 'lama:' || id;   -- baris lama: nilai unik sementara
CREATE UNIQUE INDEX perangkat_sesi_kerangka ON perangkat (sesi_id, nama_kerangka);
```

### Migrasi 003: nama milik perangkat yang dicabut bebas dipakai lagi (review ulang 3.2 R2, disetujui 01-12-2026)

Kalau si iseng join lebih dulu sebagai "Budi" lalu dikeluarkan dosen, barisnya tetap ada untuk
riwayat. Sebelum migrasi ini, baris itu tetap memegang nama "Budi". Perbaikannya:

- `UNIQUE (sesi_id, nama_panggilan)` dari migrasi 001 dibuang dengan **membangun ulang tabel**
  `perangkat` (prosedur 12 langkah SQLite). Nama mentah yang sama pasti berkerangka sama, jadi
  aturan ini tidak dibutuhkan lagi.
- UNIQUE kerangka hanya berlaku untuk perangkat yang **belum dicabut** (indeks parsial).
- Pengganti indeks pencarian per sesi: `idx_perangkat_sesi`.
- Selama migrasi, `db/basisdata.ts` mematikan foreign key sementara, supaya `DROP TABLE` tidak
  memicu `ON DELETE CASCADE`/`SET NULL` ke `jendela_aktivitas`, `hasil_tantangan`, dan
  `peristiwa`. Sebelum transaksi selesai, `PRAGMA foreign_key_check` memastikan tidak ada rujukan
  yang rusak; bila ada, migrasi dibatalkan seluruhnya.

```sql
-- isi lengkap: apps/server/src/db/migrasi/003_nama_dicabut_bebas.sql
CREATE TABLE perangkat_baru (... kolom sama, tanpa UNIQUE (sesi_id, nama_panggilan) ...);
INSERT INTO perangkat_baru SELECT ... FROM perangkat;
DROP TABLE perangkat;
ALTER TABLE perangkat_baru RENAME TO perangkat;
CREATE INDEX idx_perangkat_sesi ON perangkat (sesi_id);
CREATE UNIQUE INDEX perangkat_sesi_kerangka_aktif
  ON perangkat (sesi_id, nama_kerangka) WHERE dicabut_pada IS NULL;
```

### Migrasi 004: paling banyak satu sesi aktif (review 3.3 Q2, disetujui 02-12-2026)

Aturan "hanya satu sesi aktif" (keputusan lead 3.3) sebelumnya hanya dijaga kode rute dosen.
Sekarang database sendiri menolak sesi aktif kedua. Database lama yang terlanjur punya beberapa
sesi aktif dirapikan dulu: yang terbaru tetap aktif, sisanya ditandai selesai.

```sql
-- isi lengkap: apps/server/src/db/migrasi/004_satu_sesi_aktif.sql
UPDATE sesi SET status = 'selesai', selesai_pada = COALESCE(selesai_pada, dibuat_pada)
WHERE status = 'aktif' AND rowid <> (SELECT rowid FROM sesi WHERE status = 'aktif'
                                     ORDER BY dibuat_pada DESC, rowid DESC LIMIT 1);
CREATE UNIQUE INDEX satu_sesi_aktif ON sesi (status) WHERE status = 'aktif';
```

## Volume data yang diperkirakan (satu kuliah 100 menit)

| Tabel | Baris | Perkiraan ukuran |
|---|---|---|
| `jendela_aktivitas`, 60 HP | 60 × 3000 = 180.000 | ± 25 MB |
| `jendela_aktivitas`, +500 virtual | + 1.500.000 | ± 200 MB |
| lainnya | < 10.000 | < 1 MB |

**Usulan:** jendela dari perangkat virtual **tidak disimpan per baris**. Agregasinya cukup ada di
memori untuk statistik dan metrik, sehingga database tetap kecil dan hanya berisi data HP asli.
Opsi `SIMPAN_VIRTUAL=1` tersedia bila ingin data virtual ikut diekspor.

## Contoh query untuk dibahas di kelas

```sql
-- Distribusi aktivitas per menit selama kuliah
SELECT (diterima_pada / 60000) * 60000 AS menit, aktivitas, COUNT(*) AS jumlah
FROM jendela_aktivitas WHERE sesi_id = ?
GROUP BY menit, aktivitas ORDER BY menit;

-- Persentase pesan hilang per perangkat (dari celah nomor seq)
SELECT perangkat_id,
       100.0 * (MAX(seq) - MIN(seq) + 1 - COUNT(*)) / (MAX(seq) - MIN(seq) + 1) AS hilang_pct
FROM jendela_aktivitas WHERE sesi_id = ? GROUP BY perangkat_id;

-- Penghematan bandwidth berkat edge computing
SELECT SUM(bytes_mentah) AS mentah, SUM(bytes_terkirim) AS terkirim,
       100.0 * (1 - 1.0 * SUM(bytes_terkirim) / SUM(bytes_mentah)) AS hemat_pct
FROM jendela_aktivitas WHERE sesi_id = ?;
```
