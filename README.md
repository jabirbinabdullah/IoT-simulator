# Simulator IoT — "Kelas sebagai Jaringan Sensor"

Model dan simulator IoT untuk mata kuliah **Internet of Things** (S1 Teknologi Informasi).
Smartphone mahasiswa menjadi bagian dari sistem IoT sungguhan. Setiap HP berperan sebagai
**sensor**, **edge computer**, dan **aplikasi/aktuator** dalam arsitektur IoT 4 lapisan.
Satu kelas berisi 40 mahasiswa menjadi jaringan 40 node sensor yang terlihat bekerja secara
langsung di layar proyektor.

> **Status:** sedang dikembangkan (Fase 4 dari 7 selesai dan ditutup).
> Server kelas dan simulator perangkat virtual sudah berjalan lewat terminal; aplikasi HP dan
> tampilan proyektor/panel dosen menyusul di Fase 5–6.

## Skenario: crowd-sensing aktivitas

Mahasiswa membuka web app di HP, memindai QR, lalu bergabung dengan nama panggilan. HP membaca
accelerometer, mengenali aktivitas (**diam / jalan / lari / lompat**) dan menghitung langkah
**di HP itu sendiri** (edge computing), lalu hanya mengirim ringkasan ±250 byte setiap 2 detik.
Dashboard proyektor menampilkan statistik kelas, papan peringkat, dan aliran data di keempat lapisan.
Dosen bisa memberi tantangan ("lompat 10 kali!") dan mengirim perintah balik ke HP berupa getar,
warna layar, atau pesan. Dengan begitu, loop IoT tertutup sampai ke aktuator.

Perangkat **virtual** (simulator) memakai pipeline edge yang sama dengan HP asli, sehingga kelas
bisa ditambah ratusan perangkat untuk mendemokan skalabilitas.

## Arsitektur 4 lapisan

```mermaid
flowchart LR
  subgraph L1["L1 Persepsi + Edge (HP / perangkat virtual)"]
    S["Accelerometer"] --> E["Pipeline edge<br/>fitur, langkah, klasifikasi"]
  end
  subgraph L2["L2 Jaringan"]
    M["MQTT over WebSocket<br/>lewat Cloudflare Tunnel"]
  end
  subgraph L3["L3 Pemrosesan (laptop dosen)"]
    B["Broker Aedes"] --> P["Server Node.js<br/>agregasi, aturan, SQLite"]
  end
  subgraph L4["L4 Aplikasi"]
    D["Dashboard proyektor"]
    T["Panel dosen"]
    H["HP: statistik + aktuator"]
  end
  E -- "ringkasan ±250 B / 2 dtk" --> M --> B
  P --> D
  T -- "tantangan, perintah" --> P
  P -- "getar / warna / pesan" --> M --> H
```

Mengirim ringkasan hasil edge, bukan data mentah, menghemat bandwidth sekitar **95%**
(±5 KB → ±260 B per jendela 2 detik). Penghematan ini adalah alasan utama edge computing dipakai.

## Prinsip privasi dan keamanan

- **Data sensor mentah tidak pernah meninggalkan HP.** Yang dikirim hanya ringkasan hasil edge.
- **Tanpa data pribadi:** tidak ada NIM, email, atau nama asli. Mahasiswa cukup memakai nama panggilan.
- Setiap pesan divalidasi dengan skema `zod` yang ketat, ACL MQTT membatasi setiap perangkat ke
  topiknya sendiri, dan kata sandi hanya disimpan di `.env` (tidak masuk Git).
- Data sesi disimpan paling lama 7 hari dan bisa dihapus dengan satu tombol.

## Teknologi

| Bagian | Pilihan |
|---|---|
| Bahasa | TypeScript (Node.js 24) |
| Struktur | npm workspaces (`packages/*`, `apps/*`) |
| Server | Fastify + Aedes (broker MQTT) + SQLite (better-sqlite3) |
| Frontend | Vite + Vue 3 + Chart.js (PWA) |
| Validasi pesan | zod |
| Tes | Vitest |

## Struktur folder

```
docs/                 desain: arsitektur, skema pesan, skema database, ADR, wireframe
packages/shared/      kode bersama untuk server, HP, dan simulator
  src/skema/          skema zod untuk pesan MQTT dan REST
  src/edge/           algoritma edge (sinyal sintetis, fitur, langkah, klasifikasi)
  src/topik.ts        pembentuk dan pengurai topik MQTT
  src/konstanta.ts    ambang dan angka penting, dikumpulkan agar mudah didiskusikan di kelas
apps/server/          server: broker MQTT, pemrosesan, REST API, perangkat virtual
apps/web/             aplikasi HP (Vite + Vue), sedang dibangun (Fase 5)
scripts/              gate lokal, uji asap, kendali perangkat virtual
```

## Menjalankan

Syarat: Node.js 24 atau lebih baru.

```bash
npm install          # instal dependensi
npm test             # jalankan semua tes
npm run typecheck    # periksa tipe TypeScript
npm run uji:asap     # uji asap: server sungguhan (proses + HTTP + MQTT; tidak ikut npm test)
npm run uji:beban    # uji beban 500 lalu 1000 perangkat virtual (±3 menit; tidak ikut npm test)
```

Menjalankan server: salin `.env.example` menjadi `.env`, isi `TEACHER_PASSWORD`, lalu:

```bash
npm run build                            # bangun aplikasi HP (ulangi bila kodenya berubah)
npm run start -w @iot/server             # server di http://127.0.0.1:3000, halaman HP di /hp
npm run virtual -- sesi "Pertemuan 5"    # buat sesi kelas, cetak kode gabung (server harus menyala)
npm run virtual -- tambah 500            # perangkat virtual di sesi aktif
npm run virtual -- status                # jumlah perangkat
npm run virtual -- hapus                 # hapus semua perangkat virtual
```

Mengakhiri atau menghapus sesi masih lewat REST API ([arsitektur](docs/arsitektur.md) §9). Panel
dosen dan web app menyusul di Fase 5–6.

## Peta jalan

| Fase | Isi | Status |
|---|---|---|
| 0 | Kerangka proyek | ✅ selesai |
| 1 | Desain detail dan diagram | ✅ selesai |
| 2 | Kode bersama: skema pesan, topik, algoritma edge | ✅ selesai |
| 3 | Server (L2 + L3): broker, join/token, ACL, agregasi, SQLite, REST | ✅ selesai |
| 4 | Simulator perangkat virtual | ✅ selesai |
| 5 | Aplikasi HP (PWA): sensor, edge, aktuator | ⏳ |
| 6 | Dashboard proyektor dan panel dosen | ⏳ |
| 7 | Uji coba kelas, uji beban, panduan demo | ⏳ |

## Dokumentasi

- [Arsitektur](docs/arsitektur.md): lapisan, alur, pipeline edge, topik MQTT, keamanan
- [Skema pesan](docs/skema-pesan.md): format pesan MQTT dan REST
- [Skema database](docs/skema-database.md)
- [Ringkasan Fase 3](docs/ringkasan-fase3.md) dan [Fase 4](docs/ringkasan-fase4.md)
- [Catatan keputusan arsitektur (ADR)](docs/adr.md)
- [Wireframe](docs/wireframe.md)

## Lisensi

[MIT](LICENSE): bebas dipakai, diubah, dan dibagikan, termasuk untuk mengajar di kelas lain,
selama pemberitahuan hak cipta dan lisensinya tetap disertakan.
