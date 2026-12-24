# Rencana Fase 4: perangkat virtual

**Status: DISETUJUI lead pada 08-12-2026** (keputusan 1–6 di bawah diterima semua). Semua tahap
selesai dan fase **DITUTUP oleh lead pada 24-12-2026**; ringkasan di [ringkasan-fase4.md](ringkasan-fase4.md).

## Tujuan

Perangkat virtual yang sudah bisa dibuat di server (tugas 3.9) mulai "hidup". Tiap perangkat
membangkitkan sinyal sintetis, mengolahnya dengan pipeline edge yang sama dengan HP, lalu mengirim
ringkasannya. Hasil akhir: demo 500 perangkat virtual.

## Alur

```mermaid
flowchart LR
  S["Skrip dosen<br/>(npm run virtual)"] -->|"POST / DELETE …/sesi/{id}/virtual"| DB[("Database")]
  DB -->|"dicek tiap 1 dtk"| P["Penggerak virtual (baru)<br/>perilaku → buatSinyal 50 Hz → PipelineEdge"]
  P -->|"virtualOnline → terbitkanVirtual"| I["ingest<br/>(batas laju, zod, seq)"]
  I --> A["statistik dan proyektor"]
```

Waktu kirim disebar: tiap 100 ms hanya sekitar 1/20 perangkat yang diproses, bukan semua serentak.

## Tahapan (satu PR per tahap, berurutan)

| Tahap | Isi | Selesai bila | Ukuran |
|---|---|---|---|
| 4.0 Ukur dulu | Percobaan sekali pakai: beban CPU sinyal + pipeline untuk 1000 perangkat | Angka dilaporkan; bila terlalu berat, kembali ke lead dulu | XS |
| 4.1 Perilaku | Fungsi murni: jadwal aktivitas dan ciri tiap perangkat, bisa diulang dari benih | Tes: klasifikasi sesuai aktivitas yang dibangkitkan, tidak ada langkah yang dipotong server | S |
| 4.2 Penggerak | Jalan, berhenti, sebar waktu kirim, berhenti saat dihapus atau sesi selesai, tahan galat | Tes dengan jam tiruan: tanpa penolakan, tanpa baris peristiwa per perangkat | M |
| 4.3 Skrip dosen | `npm run virtual -- tambah 500 \| hapus \| status` | Jalan terhadap server sungguhan | S |
| 4.4 Uji beban | 500 lalu 1000 perangkat plus beberapa HP tiruan | Target di bawah tercapai | S |
| 4.5 Review | Agen tester, review keamanan, review kode, ringkasan Fase 4 | Temuan diputuskan lead, `ci-local` hijau | M |

File baru: `apps/server/src/virtual/` dan `scripts/`. File lama yang disentuh: `aplikasi.ts`,
`main.ts`, `package.json`, dokumen, dan bila perlu `mqtt/broker.ts` (menyalakan banyak perangkat
dalam satu transaksi).

Syarat penggerak dari review 3.9b tetap berlaku (`arsitektur.md` §8): `virtualOnline` dulu, selalu
di bawah batas K3 dan ember 2 pesan/detik, hentikan perangkat yang mendapat `pesan`/`putus`, sebar
waktu kirim, `PipelineEdge.tambah()` di dalam `try/catch`.

## Target uji beban (500 perangkat)

- 500 perangkat online, sekitar 250 pesan per detik, tidak ada yang ditolak.
- Siaran tantangan sampai ke HP tiruan dalam waktu kurang dari 1 detik.
- API tetap menjawab dalam waktu kurang dari 200 ms (p95).
- Angka untuk 1000 perangkat dilaporkan apa adanya. Uji beban penuh tetap di Fase 7.

## Keputusan lead (08-12-2026)

1. Perangkat virtual bergerak otomatis begitu dibuat, berhenti saat dihapus atau sesi selesai.
   Tanpa endpoint baru.
2. Setelah server restart, perangkat virtual sesi aktif bergerak lagi otomatis (mengubah catatan
   3.9b "tetap tercatat tetapi offline").
3. Campuran aktivitas: diam 40 %, jalan 35 %, lari 15 %, lompat 8 %, dikocok 2 % (menjadi
   `tidak_diketahui`). Tiap perangkat berganti aktivitas tiap 10–40 detik.
4. Sebelum ada panel (Fase 6), dosen memakai skrip 4.3: kata sandi dari `.env`, hanya ke
   `localhost`, tanpa dependensi baru.
5. Statistik kelas tidak diubah: aktivitas, total langkah, leaderboard, dan latensi hanya dari HP
   asli. Dashboard Fase 6 bisa menghitung distribusi virtual dari telemetri yang diteruskan.
6. `broker.ts` dan `dosen.ts` tidak dipecah sekarang.

## Asumsi

- Penggerak berjalan di dalam proses server; folder `apps/simulator` tidak dibuat (dokumen
  arsitektur diperbarui).
- Laju sampel tetap 50 Hz tanpa pengaturan.
- `SIMPAN_VIRTUAL` tetap mati secara bawaan.
- Perangkat virtual tetap tidak ikut tantangan dan leaderboard.
- Penggerak dimatikan di tes lama supaya tidak mengganggu.

## Di luar cakupan

Tampilan apa pun (HP, proyektor, panel dosen), skenario yang diatur dosen, endpoint baru, perubahan
skema database, dependensi baru.

## Kemajuan

| Tahap | Status |
|---|---|
| 4.0 | selesai: 1000 perangkat ±20 % satu inti (i5-10210U), memori ±55 MB, putaran 100 ms p50 17 ms / p99 30 ms; biaya ingest belum termasuk (diukur di 4.4) |
| 4.1 | selesai: `apps/server/src/virtual/perilaku.ts` |
| 4.2 | selesai: `apps/server/src/virtual/penggerak.ts`, menyala lewat `main.ts` |
| 4.3 | selesai: `scripts/virtual.ts`, isi di `apps/server/src/virtual/perintah-skrip.ts`; perintah `sesi "<judul>"` ditambahkan (disetujui 2026-12-08) |
| 4.4 | selesai: `scripts/uji-beban.ts` (`npm run uji:beban`), target 500 tercapai; angka di bawah |
| 4.5 | selesai: review tester, keamanan, dan kode; temuan diputuskan lead dan diperbaiki (PR #40–#42); ringkasan di [ringkasan-fase4.md](ringkasan-fase4.md) |

### Hasil uji beban 4.4 (14-12-2026)

i3-9100T (4 inti), RAM 16 GB, Node 24, 60 detik per tingkat, 10 HP tiruan, `SIMPAN_VIRTUAL=0`.

| Ukuran | 500 perangkat | 1000 perangkat |
|---|---|---|
| Perangkat online terendah | 500 | 1000 |
| Telemetri virtual di proyektor (pesan/dtk) | ±250 | ±500 |
| Ditolak (`tolak_*`) / galat server | 0 / 0 | 0 / 0 |
| `GET …/perangkat` p95 | 13 ms | 32 ms |
| Siaran tantangan ke HP tiruan (terlama) | 25 ms | 26 ms |
| CPU server (satu inti) | ±13 % | ±24 % |
| Memori puncak server | ±250 MB | ±380 MB |

Batasan: semua lewat `localhost` (tanpa Cloudflare Tunnel dan Wi-Fi), skrip penguji di laptop
yang sama, dan proyektor tiruan hanya menghitung pesan (tidak menggambar). Angka berubah sedikit
antarjalan (memori 1000 perangkat 304–380 MB). Uji beban penuh tetap di Fase 7.
