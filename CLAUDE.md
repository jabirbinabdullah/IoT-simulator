# Proyek: Simulator IoT "Kelas sebagai Jaringan Sensor"

## Apa proyek ini
Model dan simulator IoT untuk kuliah IoT (S1 Teknologi Informasi). Smartphone mahasiswa berperan sebagai
lapisan sensor, edge computer, dan lapisan aplikasi (termasuk aktuator) dalam arsitektur IoT 4 lapisan:
L1 Persepsi + edge (HP) → L2 Jaringan (MQTT over WebSocket lewat Cloudflare Tunnel) → L3 Pemrosesan
(server Node.js di laptop dosen) → L4 Aplikasi (HP, dashboard proyektor, panel dosen).
Skenario MVP: crowd-sensing aktivitas (diam / jalan / lari / lompat + hitung langkah).
Perangkat virtual (simulator) memakai pipeline edge yang sama dengan HP asli.

## Alat yang dipakai
- Bahasa: TypeScript (Node.js 24)
- Struktur: npm workspaces (`packages/*`, `apps/*`)
- Server: Fastify + Aedes (broker MQTT) + SQLite (better-sqlite3)
- Frontend: Vite + Vue 3 + Chart.js (PWA)
- Validasi pesan: zod
- Tes: Vitest

## Aturan untuk Claude
- Lead project adalah dosen pengampu. Setiap pekerjaan besar (perencanaan, pilihan teknologi, impor
  komponen/dependensi, coding per fase, skema database, review keamanan, review kode) DISAJIKAN DULU
  untuk disetujui. Jangan mulai sebelum disetujui.
- Pekerjaan rutin (commit, push, merge) cukup dilaporkan singkat.
- Desain arsitektur dan alur kerja selalu disertai diagram/visualisasi.
- Kerjakan satu tugas kecil dalam satu waktu, mengikuti loop: Plan → Build → Test → Review → Save.
- Jalankan tes setelah setiap perubahan. Jika tes gagal, perbaiki penyebabnya; jangan hapus tesnya.
- Jangan pernah menaruh kata sandi atau kunci rahasia di kode. Simpan di file `.env` (tidak masuk Git).
- Data sensor mentah tidak boleh meninggalkan HP; hanya ringkasan hasil edge yang dikirim.
- Jangan simpan data pribadi mahasiswa (NIM, email, nama asli). Cukup nama panggilan.
- Gunakan bahasa Indonesia yang sederhana dalam penjelasan, komentar, dan dokumen.
- Setelah satu tugas selesai, gunakan skill `commit` untuk menyimpan ke Git.
- Gunakan agen `tester` untuk tes, dan agen `security-reviewer` untuk apa pun tentang token,
  autentikasi, ACL MQTT, atau data pengguna.

## Cara menjalankan
- Instal dependensi: `npm install`
- Jalankan tes: `npm test`
- Uji asap server sungguhan (proses + HTTP + MQTT/WS + restart, tidak ikut `npm test`): `npm run uji:asap`
- Uji beban 500 lalu 1000 perangkat virtual (±3 menit, tidak ikut `npm test`): `npm run uji:beban`
- Build aplikasi HP: `npm run build` (hasil di `apps/web/dist`)
- Menjalankan aplikasi: `npm run build`, lalu `npm run start -w @iot/server`; halaman HP di `http://localhost:3000/hp` (perlu `.env`)
