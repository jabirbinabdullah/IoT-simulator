# Catatan Keputusan Arsitektur (ADR)

> Status: **Disetujui lead project (Fase 1, 30-11-2026)**
> Format singkat: Konteks → Keputusan → Konsekuensi. Keputusan baru ditambahkan di bawah,
> keputusan lama tidak dihapus (cukup diberi status "Diganti oleh ADR-xxx").

---

## ADR-001 · Server di laptop dosen + Cloudflare quick tunnel
**Status:** Disetujui (pertemuan perencanaan, 30-11-2026)

**Konteks:** Browser hanya memberi akses sensor lewat HTTPS. WiFi kampus sering memblokir
koneksi antar-perangkat (*client isolation*).
**Keputusan:** Server berjalan di laptop dosen. `cloudflared tunnel --url http://localhost:3000`
memberi URL `https://….trycloudflare.com` tanpa akun.
**Konsekuensi:** (+) HTTPS sah tanpa sertifikat sendiri; HP bisa memakai WiFi atau data seluler;
data tetap di laptop dosen. (−) Butuh internet; URL berubah setiap kali dijalankan (diatasi
dengan QR otomatis); latensi bertambah ±50–150 ms karena lalu lintas melewati Cloudflare. Bahan
diskusi: bandingkan dengan arsitektur cloud sungguhan.
**Perubahan (26-12-2026, disetujui lead):** server kelas utama pindah ke PC Linux dengan Tailscale
Funnel di port 443 (alamat tetap); laptop + quick tunnel menjadi cadangan. Lihat
[rencana-5.4b.md](rencana-5.4b.md).

## ADR-002 · Aplikasi HP sebagai web app (PWA)
**Status:** Disetujui (30-11-2026)

**Konteks:** HP mahasiswa beragam (Android/iPhone), dan tidak realistis meminta semua orang
menginstal aplikasi.
**Keputusan:** Satu web app (Vite + Vue 3) dengan rute `/hp`, `/proyektor`, `/dosen`.
**Konsekuensi:** (+) Cukup pindai QR. (−) Sensor berhenti saat layar mati (diatasi dengan Wake
Lock); iOS tidak mendukung getar dan baterai (diganti kilat layar / `null`); sensor cahaya tidak
tersedia.

## ADR-003 · MQTT over WebSocket sebagai protokol L2
**Status:** Disetujui (30-11-2026)

**Konteks:** Proyek ini harus mengajarkan protokol IoT sungguhan, sementara browser tidak bisa
membuka koneksi TCP mentah.
**Keputusan:** MQTT 3.1.1 di atas WebSocket (`wss://…/mqtt`), dengan pola pub/sub, QoS 0/1,
retained, dan Last Will.
**Alternatif yang ditolak:** WebSocket/Socket.IO biasa (bukan protokol IoT); HTTP polling
(boros, tidak real-time); CoAP (tidak bisa dari browser).
**Konsekuensi:** (+) Konsep yang diajarkan sama dengan yang dipakai industri; mahasiswa bisa
menyambung dengan klien MQTT lain (mis. MQTT Explorer) sebagai latihan. (−) Perlu lapisan
auth/ACL sendiri.

## ADR-004 · Aedes sebagai broker, tertanam di proses server
**Status:** Disetujui (30-11-2026)

**Konteks:** Butuh broker dengan hook autentikasi dan otorisasi per pesan, dan dosen tidak perlu
memasang perangkat lunak tambahan.
**Keputusan:** `aedes` dijalankan di dalam proses Node.js yang sama dengan Fastify, lewat
WebSocket di path `/mqtt`.
**Alternatif yang ditolak:** Mosquitto (instalasi terpisah, ACL lewat file/plugin);
EMQX/HiveMQ (terlalu berat untuk satu laptop).
**Konsekuensi:** (+) Satu proses, satu port, satu tunnel; hook `authenticate`,
`authorizePublish`, dan `authorizeSubscribe` ditulis dalam TypeScript dan bisa diuji. (−) Skala
terbatas pada satu proses, tetapi cukup untuk ±1000 perangkat (dibuktikan di Fase 7).

## ADR-005 · SQLite (better-sqlite3) sebagai penyimpanan
**Status:** Disetujui (30-11-2026)

**Konteks:** Data satu kuliah berukuran puluhan MB, dan hanya ada satu penulis (server).
**Keputusan:** SQLite mode WAL lewat `better-sqlite3`, dengan penulisan batch tiap 1 detik
dalam satu transaksi.
**Alternatif yang ditolak:** InfluxDB/TimescaleDB (lebih "IoT", tetapi butuh server DB
terpisah); `node:sqlite` bawaan (API masih berubah-ubah).
**Konsekuensi:** (+) Satu file yang bisa dibuka mahasiswa; tanpa instalasi. (−) `better-sqlite3`
adalah modul native, tetapi tersedia prebuilt untuk Windows/Node 24 sehingga tidak perlu
compiler. Bahan diskusi: kapan time-series DB benar-benar dibutuhkan.

## ADR-006 · Edge mengirim ringkasan, dan kode edge dibagi bersama
**Status:** Disetujui (30-11-2026)

**Konteks:** Data mentah 50–60 Hz dari 60 HP ≈ 900 MB per kuliah, dan juga membawa isu privasi.
**Keputusan:** Klasifikasi dilakukan di HP; yang dikirim hanya ringkasan per 2 detik. Algoritma
edge ditulis sekali di `packages/shared` dan dipakai juga oleh simulator.
**Konsekuensi:** (+) Hemat ±95% bandwidth; data mentah tidak pernah keluar dari HP; model
(simulator) dan dunia nyata menjalankan kode yang identik. (−) Algoritma edge harus berupa
TypeScript murni (tanpa API browser) agar bisa jalan di Node.

## ADR-007 · Validasi dengan zod di semua titik masuk
**Status:** Disetujui (30-11-2026)

**Keputusan:** Satu definisi skema di `packages/shared`. Server memvalidasi setiap pesan MQTT
dan body HTTP; HP memvalidasi setiap perintah yang diterima.
**Konsekuensi:** Tipe TypeScript otomatis selaras dengan validasi; pesan rusak ditolak dan
tercatat sebagai peristiwa `tolak_skema`.

## ADR-008 · Frontend: Vue 3 + Chart.js, tanpa pustaka UI besar
**Status:** Disetujui (30-11-2026)

**Konteks:** Butuh UI reaktif yang ringan di HP murah, mudah dibaca mahasiswa, dan
visualisasi 4 lapisan yang khusus.
**Keputusan:** Vue 3 (Composition API) + Chart.js untuk grafik standar + SVG buatan sendiri
untuk visualisasi aliran 4 lapisan; CSS sendiri dengan variabel tema.
**Konsekuensi:** (+) Bundle kecil (target < 200 KB gzip untuk `/hp`). (−) Komponen UI ditulis
sendiri.
