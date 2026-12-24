# Ringkasan Fase 4 — Perangkat virtual (simulator)

**Status: DITUTUP oleh lead pada 24-12-2026.** Berikutnya: rencana Fase 5 (aplikasi HP/PWA),
disajikan dulu untuk disetujui; dikerjakan di sesi baru.

Fase 4 berjalan 08–24 Desember 2026, dari tahap 4.0 sampai 4.5. Setiap perubahan lewat branch dan
PR; PR terakhir fase ini #38–#42. Rencana dan keputusan awal ada di [rencana-fase4.md](rencana-fase4.md),
rancangan di [arsitektur.md](arsitektur.md) §8 ("Penggerak perangkat virtual"). Dokumen ini hanya
ringkasannya.

## 1. Apa yang sudah dibangun

```mermaid
flowchart LR
  S["skrip dosen<br/>npm run virtual"] -->|"REST + cookie"| DB[("database")]
  DB -->|"dicek tiap 1 dtk"| P["penggerak<br/>tick 100 ms, 20 slot"]
  P --> F["PerangkatSintetis<br/>sinyal 50 Hz + pipeline edge"]
  F -->|"terbitkanVirtual"| I["ingest<br/>ember K2 + batas K3"]
  I --> A["statistik / proyektor"]
```

Perangkat virtual memakai pipeline edge yang sama dengan HP, lalu masuk lewat jalur ingest yang sama.
Penggerak berjalan di dalam proses server (tidak ada folder `apps/simulator`).

| Tahap | Hasil | Berkas |
|---|---|---|
| 4.0 Ukur dulu | 1000 perangkat ±20 % satu inti, memori ±55 MB | percobaan sekali pakai |
| 4.1 Perilaku | sinyal dan ciri tiap perangkat dari benih, bisa diulang | `virtual/perilaku.ts` |
| 4.2 Penggerak | kiriman disebar 20 slot, perangkat yang ditolak dihentikan, tahan galat | `virtual/penggerak.ts` |
| 4.3 Skrip dosen | `npm run virtual -- sesi / tambah / hapus / status` | `scripts/virtual.ts`, `virtual/perintah-skrip.ts` |
| 4.4 Uji beban | `npm run uji:beban`: 500 lalu 1000 perangkat | `scripts/uji-beban.ts`, `scripts/bantu-uji.ts` |
| 4.5 Review | tester, review keamanan, review kode; semua temuan diputuskan | PR #40–#42 |

Ukuran: ±2.400 baris untuk Fase 4 (penggerak, perilaku, skrip dosen, skrip uji), 54 file tes dengan
2.734 tes lulus. `npm run uji:asap` memeriksa 48 langkah alur kelas pada server sungguhan, dan
`npm run uji:beban` menjalankan 12 pemeriksaan.

## 2. Hasil uji beban (4.4)

Laptop i3-9100T (4 inti), RAM 16 GB, Node 24; 60 detik per tingkat, 10 HP tiruan, `SIMPAN_VIRTUAL=0`.

| Ukuran | 500 perangkat | 1000 perangkat |
|---|---|---|
| Perangkat online terendah | 500 | 1000 |
| Telemetri virtual di proyektor (pesan/dtk) | ±250 | ±500 |
| Ditolak (`tolak_*`) / galat server | 0 / 0 | 0 / 0 |
| `GET …/perangkat` p95 | 13 ms | 32 ms |
| Siaran tantangan ke HP tiruan (terlama) | 25 ms | 26 ms |
| CPU server (satu inti) | ±13 % | ±24 % |
| Memori puncak server | ±250 MB | ±380 MB |

Target 500 perangkat tercapai; 1000 perangkat hanya dilaporkan. Angka berubah sedikit antarjalan
(memori 1000 perangkat 304–380 MB). Batasan: semua lewat `localhost` (tanpa Cloudflare Tunnel dan
Wi-Fi), skrip penguji di laptop yang sama, dan proyektor tiruan hanya menghitung pesan.

## 3. Keamanan dan privasi

- Perangkat virtual tidak bisa menyamar jadi HP, tidak masuk papan peringkat, tantangan, atau
  statistik HP.
- `SIMPAN_VIRTUAL=0` menjaga database: jendela virtual tidak ditulis.
- Batas langkah dan lompatan (K3) tidak pernah terlewati (17.988 jendela diukur).
- Skrip dosen hanya bicara ke `127.0.0.1`, menolak pengalihan, menolak berjalan bila Node memakai
  proxy, dan tidak pernah mencetak kata sandi atau cookie.
- Review keamanan 4.5, ditambah dua review ulang untuk perbaikannya (PR #41 dan #42): **tidak ada
  temuan Tinggi**.

## 4. Temuan review 4.5 dan keputusannya

Keputusan lead: temuan rendah ikut diperbaiki.

| ID | Tingkat | Masalah | Perbaikan |
|---|---|---|---|
| T1 | Sedang | Jam server mundur jauh: isi ulang pembatas laju membeku, semua perangkat virtual ditolak lalu dihentikan sampai server restart | titik isi ulang pindah ke jam baru tanpa menambah token, di `EmberToken`, izin K3, dan ember paket MQTT (PR #41) |
| P1 | Rendah | perangkat yang dihentikan tetap tercatat online di DB | `virtualOffline` saat dihentikan (PR #40) |
| P2 | Rendah | galat di satu sesi membatalkan pencocokan semua sesi | tiap sesi ditangani sendiri (PR #40) |
| P3 | Rendah | log "dihentikan" tanpa jumlah | log memuat jumlah perangkat (PR #40) |
| S1–S4 | Rendah | skrip uji: komentar `.env` keliru, server anak bisa tertinggal, kesiapan hanya cek status, variabel proxy ikut terbawa | PR #42 |
| S5 | Rendah | `ci-local.ps1` tidak memindai berkas baru | PR #42 |
| K1–K2 | Rendah | skrip dosen: cookie diambil tanpa cek nama, `NODE_USE_ENV_PROXY=0` dianggap menyala | PR #42 |
| K3 | Rendah | galat 404/405/408/429 dijawab `permintaan_tidak_valid` (berasal dari 3.10) | kode galat sendiri (PR #42) |

Perbaikan T1 menambah satu tempat yang tidak ada di rencana awal (`penjaga-paket.ts`), ditemukan
review keamanan. Efek samping jam yang bergoyang kecil: token ekstra paling banyak sebesar lamanya
jam mundur kali laju isi, dibatasi kapasitas ember, dan tidak bisa dipicu dari jauh.

**Dicatat, tidak diperbaiki (rendah):**
- Progres tantangan tertahan sampai jam menyusul bila jam mundur (`mesin-tantangan.ts`).
- `antreanTerbit` di `broker.ts` tidak berbatas (informasi saja, tidak bisa dieksploitasi).
- Berkas biner baru yang belum di-add hanya terbaca "Binary files differ" di pemindaian gitleaks.
- Peringatan Fastify `FSTDEP022` (opsi router, dihapus di fastify@6).

## 5. Batas yang diketahui

- **Belum pernah dicoba:** HP sungguhan, Cloudflare Tunnel, Wi-Fi kelas, proyektor, dan kelas
  sungguhan. Beban hanya diukur lewat `localhost`.
- `npm run uji:asap` dan `npm run uji:beban` tidak ikut `npm test` (memakai proses server dan port
  sungguhan; uji beban ±3 menit).
- Retensi 7 hari hanya berjalan saat server dinyalakan (dari Fase 3).
- gitleaks bisa melewatkan kunci contoh berentropi rendah; ini soal pola, bukan skrip.
- Belum dipastikan apakah `npm run typecheck` ikut memeriksa `scripts/*.ts`.

## 6. Bekal untuk fase berikutnya

- **Fase 5 (PWA HP):** perangkat virtual memakai pipeline dan jalur ingest yang sama dengan HP, jadi
  bentuk pesan tidak berubah. Lihat juga bekal Fase 5 di [ringkasan-fase3.md](ringkasan-fase3.md).
- **Fase 6 (proyektor, panel dosen):** pada 1000 perangkat proyektor menerima ±500 pesan/dtk, jadi
  gambar sebaiknya per detik, bukan per pesan. Sebelum ada panel, dosen memakai skrip 4.3.
- **Fase 7 (uji kelas):** ulangi uji beban lewat Cloudflare Tunnel dan Wi-Fi kelas; periksa cakupan
  `typecheck` untuk `scripts/`; selesaikan tugas Fase 7 dari review 3.10 (lihat
  [ringkasan-fase3.md](ringkasan-fase3.md) §5).
