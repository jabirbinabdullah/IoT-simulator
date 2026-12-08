# Ringkasan Fase 3 — Server kelas (L2 jaringan + L3 pemrosesan)

**Status: DITUTUP oleh lead pada 08-12-2026.** Berikutnya: rencana Fase 4 (disajikan dulu untuk disetujui).

Fase 3 berjalan 01–07 Desember 2026, dari tugas 3.0 sampai 3.10. Tugas awal dikerjakan dengan
commit langsung; sejak 03-12-2026 setiap perubahan lewat branch dan PR (#1–#29). Keputusan rinci
setiap tugas ada di [arsitektur.md](arsitektur.md) §8 dan tabel REST §9. Dokumen ini hanya
ringkasannya.

## 1. Apa yang sudah dibangun

```mermaid
flowchart LR
  HP["HP mahasiswa<br/>(PWA, Fase 5)"] -->|"POST /api/join"| J["join<br/>kode + nama → token"]
  HP -->|"MQTT/WS<br/>telemetri, status"| B["broker Aedes<br/>ACL, batas paket,<br/>batas koneksi"]
  B --> I["ingest<br/>zod, ember laju,<br/>jam server"]
  I --> DB[("SQLite<br/>sesi, perangkat,<br/>jendela, peristiwa")]
  I --> A["agregator 1×/dtk<br/>statistik + metrik L1–L4"]
  I --> T["mesin tantangan"]
  A -->|"siaran"| P["proyektor<br/>(token monitor, Fase 6)"]
  B -->|"telemetri tanpa baterai"| P
  D["panel dosen<br/>(Fase 7)"] -->|"REST + cookie"| R["rute dosen<br/>sesi, perintah, keluarkan,<br/>ganti nama, virtual,<br/>riwayat, CSV, daftar"]
  R --> DB
  R -->|"perintah QoS 1"| B
  V["penggerak virtual<br/>(Fase 4)"] -.->|"terbitkanVirtual"| I
```

| Bagian | Isi | Tugas |
|---|---|---|
| Kerangka | Fastify, konfigurasi `.env`, `/api/info` | 3.0 |
| Database | SQLite, 4 migrasi, retensi 7 hari | 3.1 |
| Modul keamanan | token, ID acak, ember token, IP klien, saringan nama | 3.2 |
| Panel dosen | login + cookie, cek Origin, pagar rute, kelola sesi | 3.3 |
| Join HP | kode 6 karakter, nama unik, kuota 100 HP | 3.4 |
| Broker MQTT | WebSocket, ACL per topik, batas paket 2 KB, batas koneksi, token monitor | 3.5 |
| Ingest | validasi, batas laju, jam server, status online/latar/offline | 3.6 |
| Statistik | siaran statistik + metrik lapisan tiap 1 detik | 3.7 |
| Aturan | tantangan, perintah dosen, keluarkan (massal), ganti nama | 3.8 |
| Data | perangkat virtual, riwayat grafik, ekspor CSV, daftar perangkat | 3.9 |
| Review akhir | uji asap, review menyeluruh, 4 paket perbaikan | 3.10 |

Ukuran: ±6.100 baris kode server dan 49 file tes (±2.650 tes). `npm run uji:asap` menjalankan
server sungguhan, lalu memeriksa 37 langkah alur kelas, termasuk server dimatikan paksa lalu
dinyalakan lagi.

## 2. Keamanan dan privasi

- Checklist B1–B10 (§10) sudah ditegakkan di server. B5 (batas kedip/getar di HP) dan B6 (render
  aman, CSP) baru bisa selesai di Fase 5–7, karena bagiannya ada di HP dan tampilan.
- Setiap tugas dicek agen tester (termasuk uji mutasi) dan agen security-reviewer. Review
  menyeluruh 3.10 memakai model opus dan menyimpulkan: **tidak ada temuan Tinggi**.
- Privasi:
  - data sensor mentah tidak pernah keluar dari HP;
  - tanpa NIM, email, atau nama asli (nama dengan ≥ 5 angka ditolak, karakter `@` tidak boleh);
  - `token_hash` tidak pernah dikirim ke klien;
  - baterai tidak sampai ke proyektor, CSV, statistik, maupun daftar perangkat, dan disimpan
    dibulatkan ke 0,1;
  - CSV memakai label acak tanpa nama, ID, atau jam absolut.
- `npm audit --omit=dev`: 0 kerentanan (07-12-2026). gitleaks berjalan di CI dan di CI lokal.

## 3. Temuan review akhir (3.10) dan perbaikannya

| ID | Tingkat | Masalah | Perbaikan |
|---|---|---|---|
| S-1 | Sedang | CONNECT yang salah bentuk dibiarkan menggantung tanpa jawaban | CONNACK galat lalu koneksi ditutup (PR #25) |
| T2 | Rendah | perangkat virtual kehilangan tanda "virtual" setelah restart | PR #26 |
| T3 | Rendah | kode galat Fastify berbahasa Inggris (`FST_ERR_*`) sampai ke klien | kode proyek: `permintaan_tidak_valid`, `payload_terlalu_besar`, `tipe_tidak_didukung` (PR #26) |
| S-2 | Rendah | baterai ikut diteruskan ke proyektor | proyektor menerima `battery: null` (PR #28) |
| S-3 | Rendah | permintaan HTTP tanpa batas waktu | batas 30 detik (PR #28) |
| K-1/K-2 | Rapikan | konstanta mati, rumus "% hilang" ditulis dua kali | PR #29 |

## 4. Batas yang diketahui

- **Belum pernah dicoba:** HP sungguhan, Cloudflare Tunnel, proyektor, dan kelas sungguhan.
  Semua uji sejauh ini memakai klien tiruan di laptop yang sama.
- **Tes soket kadang goyah di laptop ini.** Koneksi TCP loopback kadang tidak dijawab Windows
  (`connect ETIMEDOUT`). Kejadiannya jarang, dan ulangan selalu lulus. Lead memutuskan tidak
  memakai retry (§8 P10). Satu kali run tes juga menggantung lebih dari 10 menit tanpa sebab
  yang ditemukan. Bila gate merah hanya karena gejala ini, ulangi file itu sendiri, lalu
  jalankan gate lagi.
- **Yang hilang saat server restart** (hanya tersimpan di memori): login dosen, token monitor,
  kunci join, dan beberapa hitungan. Data di DB dan total langkah tetap aman. Rinciannya ada di
  §8 "Setelah server restart".
- **Retensi 7 hari** hanya berjalan saat server dinyalakan. Sesi yang lupa diakhiri menghalangi
  pembuatan sesi baru.

## 5. Bekal untuk fase berikutnya

- **Fase 4 (perangkat virtual):**
  - penggerak sinyal berjalan di dalam proses server, lewat `virtualOnline` → `terbitkanVirtual`;
  - syarat penggerak ada di §8 3.9b: tetap di bawah batas laju, beri jeda acak, bungkus
    transaksi;
  - pertimbangkan memecah `broker.ts` dan `dosen.ts` sebelum menambah kode (§8 K-4).
- **Fase 5 (PWA HP):**
  - sambung ulang dengan jeda bertambah + acak (*backoff + jitter*);
  - tampilkan pesan dari kode CONNACK (2/5/6) dan dari kode galat REST;
  - tangani perintah `nama_diganti` dan `dikeluarkan`;
  - batasi kedip/getar (B5).
- **Fase 6–7 (proyektor, panel dosen):**
  - render teks dengan `{{ }}`, tanpa `v-html`, dan pasang header CSP (B6);
  - panel meminta daftar perangkat paling cepat tiap 2–3 detik;
  - tangani `429` tanpa coba ulang otomatis;
  - tugas Fase 7 dari review 3.10: putuskan proyektor yang token monitornya kedaluwarsa,
    `autoPong: false`, hapus sesi besar per potongan, dan `npm audit` di CI.
