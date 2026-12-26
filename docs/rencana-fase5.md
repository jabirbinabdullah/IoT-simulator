# Rencana Fase 5: aplikasi HP (PWA)

**Status: DISETUJUI lead pada 24-12-2026**, termasuk saran untuk keputusan 1–6 di bawah.

Acuan: [arsitektur.md](arsitektur.md) (§4, §6–§8, §10), [wireframe.md](wireframe.md) (bagian A),
[skema-pesan.md](skema-pesan.md), [ringkasan-fase3.md](ringkasan-fase3.md) §5,
[ringkasan-fase4.md](ringkasan-fase4.md) §6.

## Tujuan

HP mahasiswa bisa gabung dengan kode, membaca sensor gerak, mengolahnya di HP, mengirim
ringkasan lewat MQTT, menampilkan statistik kelas dan tantangan, serta menjalankan perintah dosen
(getar, warna, pesan). Data sensor mentah tidak pernah keluar dari HP.

## Alur

```mermaid
flowchart LR
  QR["QR / alamat<br/>/hp#k=KODE"] --> G["Gabung<br/>POST /api/join"]
  G --> I["Izin sensor<br/>(diketuk)"]
  I --> S["Sumber sensor<br/>devicemotion"]
  S --> E["PipelineEdge<br/>(@iot/shared)"]
  E --> Q["Antrean<br/>maks 30 jendela"]
  Q --> M["Klien MQTT<br/>wss /mqtt"]
  M <--> Server["Server kelas<br/>(sudah ada)"]
  M -->|"statistik, siaran"| UI["Tab Sensor / Aplikasi"]
  M -->|"perintah"| A["Aktuator<br/>getar, warna, pesan"]
```

Keadaan aplikasi:

```mermaid
stateDiagram-v2
  [*] --> Gabung
  Gabung --> Gabung: kode salah / nama ditolak
  Gabung --> IzinSensor: join berhasil
  IzinSensor --> Aktif: izin diberikan
  IzinSensor --> Penonton: ditolak / tak ada sensor
  Aktif --> Latar: layar mati / pindah aplikasi
  Latar --> Aktif: kembali
  Aktif --> Terputus: koneksi hilang
  Terputus --> Aktif: sambung ulang, kirim antrean
  Aktif --> Selesai: sesi berakhir / dikeluarkan
  Penonton --> Selesai: sesi berakhir / dikeluarkan
  Penonton --> TerputusPenonton: koneksi hilang
  TerputusPenonton --> Penonton: sambung ulang
```

Muat ulang halaman memakai token di `sessionStorage` tanpa join ulang (tidak muncul "Rina2" dan
kuota tidak terpakai); sensor mungkin perlu diketuk lagi. `nama_diganti` memperbarui simpanan itu.
`dikeluarkan`, `sesi_berakhir`, atau CONNACK 5 menghapusnya.

## Susunan kode

```mermaid
flowchart TB
  subgraph web["apps/web (baru)"]
    V["komponen .vue (tipis, hanya tampilan)"]
    L["logika .ts murni, bisa dites:<br/>gabung · klien MQTT · antrean · sensor ·<br/>tantangan · aktuator · keadaan"]
    V --> L
  end
  L --> Sh["packages/shared<br/>skema zod, topik, edge"]
  Sv["apps/server<br/>+ sajikan hasil build + CSP"] -->|"/hp"| web
```

## Pendekatan yang dipertimbangkan

| Pilihan | Untung | Rugi |
|---|---|---|
| **A. Dari bawah ke atas, ukur dulu (disarankan)**: kerangka, gabung, MQTT, sensor, tampilan, aktuator | tiap PR kecil dan bisa dites; risiko alat ketahuan di awal | uji HP asli baru di belakang |
| B. Irisan tipis dulu: gabung + sensor + kirim dalam satu PR, baru dirapikan | cepat terlihat di HP | PR besar, sulit direview; bergantung pada `cloudflared` sejak awal |
| C. Tanpa Vue (TypeScript + DOM saja) | bundel kecil, tanpa masalah cek tipe `.vue` | menyimpang dari ADR-008 dan stack proyek |

## Tahapan (satu PR per tahap, berurutan)

| Tahap | Isi | Selesai bila | Ukuran |
|---|---|---|---|
| 5.0 Kerangka dan ukur | `apps/web` (Vite + Vue), impor `@iot/shared`; cek tipe web (masuk `npm run typecheck`) dan build masuk `ci.yml` dan `ci-local.ps1` | sesudah `npm ci` bersih: `vue-tsc` memakai TS 6, lulus pada kode benar, dan gagal dengan galat tipe yang diharapkan (kode TS di file `.vue`); ukuran `/hp` (termasuk mqtt dan zod) dilaporkan, target < 200 KB gzip | S |
| 5.1 Server menyajikan web | file statis, rute `/hp`, header CSP (B6), tanpa `unsafe-eval` | pagar `/api/dosen*` tetap utuh; tidak ada file di luar hasil build yang bisa diambil | S |
| 5.2 Gabung | layar A1; semua kode galat REST jadi pesan Indonesia; `Retry-After`; kode terisi dari `#k=` | tes tiap kode galat; token hanya di `sessionStorage` | S |
| 5.3 Klien MQTT | modul murni: sambung, sambung ulang, antrean, status, penerima pesan | tes dengan broker asli: CONNACK, *backoff*, antrean, sambung ulang penonton, `dikeluarkan`, `sesi_berakhir` | M |
| 5.4 Sensor dan edge | izin (iOS), Wake Lock, pipeline, `latar`, penonton; sumber sinyal tiruan khusus mode dev | telemetri dari HP tiruan di browser diterima server tanpa penolakan | M |
| 5.5 Tampilan | usulan gaya visual **disetujui dulu**, lalu tab Sensor dan Aplikasi (A3, A4) | sesuai wireframe; mode gelap; grafik \|a\| ≤ 10 fps | M |
| 5.6 Aktuator | getar, warna, pesan, `pengumuman` (pesan dosen ke semua HP), `tantangan_mulai` (getar + layar oranye), hasil tantangan, `nama_diganti`; batas B5; tombol "matikan aktuator" | tes batas: jeda warna ≥ 1 detik, tidak berkedip > 3×/detik | S |
| 5.7 HP asli dan kalibrasi | uji Android dan iPhone lewat tunnel; setel ambang di `konstanta.ts` | catatan uji per HP; tes lama tetap lulus | M |
| 5.8 Review | agen tester, review keamanan, review kode, ringkasan Fase 5 | temuan diputuskan lead, CI hijau | M |

Review keamanan juga dijalankan pada 5.1, 5.2, dan 5.3 (token, CSP, data pengguna). Pada 5.1, CSP
diuji dengan bundel asli: apakah zod 4 mencoba `eval`, dan apakah `connect-src` mengizinkan `wss`
di Safari iOS. `cloudflared` dan HP asli baru dibutuhkan pada 5.7.

## Aturan klien MQTT (5.3)

- MQTT 3.1.1, *clean session*, `clientId` = `username` = `device_id`, keepalive 30–60 detik,
  Last Will `offline` tanpa retain.
- Sambung ulang bawaan pustaka dimatikan; dipakai jeda bertambah + acak sendiri. Antrean bawaan
  QoS 0 juga dimatikan, supaya batas 30 jendela benar-benar berlaku.
- **Setiap kali** tersambung: subscribe, kirim status sesuai keadaan, baru kirim antrean. HP
  bersensor yang halamannya tampil mengirim `online` + `clock_offset_ms`; penonton atau halaman
  tersembunyi mengirim `latar` (tanpa `clock_offset_ms`). Server menandai setiap klien baru
  sebagai `online`, jadi ini wajib juga saat sambung ulang.
- Berhenti permanen pada CONNACK 5, `dikeluarkan`, dan `sesi_berakhir`. CONNACK 2 atau 6 berarti
  ada bug di klien: tampilkan pesan, jangan diulang terus.
- Semua pesan dari server diperiksa dengan zod (ADR-007).
- `timerVariant: "native"` wajib: bawaan mqtt.js membuat *worker* `blob:` yang diblokir CSP (temuan 5.1).

## Hal yang tidak pas di dokumen lama, dan usulannya

| Masalah | Usulan |
|---|---|
| Penonton (tanpa sensor) tercatat `online`, jadi masuk hitungan `semua_diam` (≥ 90 % diam) dan bisa membuatnya mustahil | HP penonton mengirim status `latar`; server tidak diubah. Akibatnya di daftar dosen tampil "latar" |
| Wireframe menampilkan progres "7 / 10", tetapi server tidak mengirim progres tiap HP (hanya 5 besar) | HP menghitung perkiraan sendiri; "selesai" hanya dari `tantangan_selesai` |
| Wireframe menampilkan "latensi 180 ms", tetapi HP tidak boleh membaca `metrik` | tampilkan perkiraan arah server → HP dari `statistik.ts` + selisih jam, dengan label yang jelas |
| HP yang telat masuk atau baru tersambung tidak menerima siaran `tantangan_mulai` | kartu tantangan diambil dari `statistik.challenge` (retained) |
| Kode sesi di `?k=` akan tercatat di log server | pakai `/hp#k=KODE` (bagian `#` tidak dikirim ke server); format ini dipakai QR Fase 6 |

## Alat: cek tipe `.vue` bentrok dengan TypeScript 7

Proyek memakai TypeScript 7.0.2 yang tidak lagi menyediakan API kompiler lama (dicek di
`node_modules`). `vue-tsc` membutuhkan API itu, dan menurut
[diskusi vuejs/language-tools](https://github.com/vuejs/language-tools/discussions/6121) dan
[catatan proyek lain](https://github.com/stef-k/Wayfarer/issues/474) belum ada dukungan resmi.

Usulan: paket lama tetap TypeScript 7; `apps/web` memakai TypeScript 6 khusus untuk `vue-tsc`.
`tsconfig.json` akar mengecualikan `apps/web`. Bila 5.0 gagal membuktikannya, kembali ke lead
(cadangan: komponen `.vue` sangat tipis dan tidak dicek tipenya, logika `.ts` tetap dicek).

## Keputusan lead (24-12-2026: semua saran disetujui)

1. **Dependensi baru.** `apps/web`: `vue`, `mqtt`; dev: `vite`, `@vitejs/plugin-vue`, `vue-tsc`,
   `typescript` 6. `apps/server`: `@fastify/static`. Tanpa `vue-router`, tanpa pustaka UI, tanpa
   Chart.js di HP, tanpa pustaka tes komponen. *Saran: setuju.*
2. **Service worker.** *Saran: tidak dulu*, cukup manifest. Alamat quick tunnel berubah tiap
   dijalankan, jadi cache lama tidak berguna dan bisa membingungkan.
3. **Kalibrasi ambang** (dijanjikan untuk Fase 5) tanpa membocorkan data mentah.
   *Saran:* tampilkan fitur dan skor di HP, dicatat dari layar. Pilihan lain: mode rekam khusus
   HP dosen yang menyimpan file di HP itu; ini mengubah aturan "data mentah tidak keluar HP".
4. **Uji HP asli.** `cloudflared` belum ditemukan di laptop ini. Boleh dipasang saat 5.7? HP apa
   yang tersedia (Android, iPhone)?
5. **Penonton** mengirim `latar` (lihat tabel di atas). *Saran: setuju.*
6. **Progres dan latensi** sebagai perkiraan lokal. *Saran: setuju.*

## Asumsi

- Skema pesan, ACL, dan database tidak berubah. Server hanya ditambah penyajian file dan CSP.
- Halaman `/hp` disajikan server yang sama (satu port, satu tunnel). Server Vite hanya untuk
  pengembangan di laptop, tidak dipakai saat kelas atau lewat tunnel.
- Bahasa tampilan: Indonesia.

## Di luar cakupan

`/proyektor` dan pembuatan QR (Fase 6), `/dosen` (menyusul sesuai peta jalan), skrip
`start-kelas`, uji kelas dan uji beban lewat Wi-Fi (Fase 7), model ML.

## Kemajuan

| Tahap | Status |
|---|---|
| 5.0 | selesai: `apps/web` (Vite + Vue). `vue-tsc` memakai TypeScript 6 lewat `apps/web/cek-tipe.cjs`; sesudah `npm ci` lulus pada kode benar, gagal TS2322 (script) dan TS2339 (template) pada galat yang disengaja. Ukuran `/hp` dengan mqtt, zod, dan pipeline edge: 153,55 KB gzip (percobaan sekali pakai; target < 200 KB). Catatan untuk 5.1: bundel itu memuat `Function("")`, periksa terhadap CSP. |
| 5.1 | selesai: `apps/server/src/rute/web.ts` menyajikan `/hp`, `/assets/*`, manifest, dan ikon, satu rute per berkas (tanpa `@fastify/static`, jadi paket itu tidak dipasang). CSP diuji di Chrome dengan bundel berisi zod dan mqtt: join, sambung, dan subscribe berhasil tanpa pelanggaran, dengan zod `jitless` dan `timerVariant: "native"`. `wss` di Safari iOS belum diuji (5.7). |
| 5.2 | selesai (PR #47): layar gabung; lihat [rencana-5.2.md](rencana-5.2.md). |
| 5.3 | selesai, menunggu merge: klien MQTT; lihat [rencana-5.3.md](rencana-5.3.md). Ukuran `/hp` 156,8 KB gzip. |
