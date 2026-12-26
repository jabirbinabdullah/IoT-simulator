# Arsitektur Sistem — Simulator IoT "Kelas sebagai Jaringan Sensor"

> Status: **Disetujui lead project (Fase 1, 30-11-2026)**
> Dokumen terkait: [skema-pesan.md](skema-pesan.md) · [skema-database.md](skema-database.md) · [adr.md](adr.md) · [wireframe.md](wireframe.md)
> Diagram ditulis dalam Mermaid (tampil otomatis di GitHub; di VS Code pasang ekstensi *Markdown Preview Mermaid Support*).

## 1. Ide utama

Jaringan smartphone global adalah sistem IoT terbesar di dunia. Setiap HP punya sensor, prosesor
(edge), konektivitas, dan layar/getar (aktuator). Di kelas, **setiap HP mahasiswa memainkan tiga
peran sekaligus**:

| Peran | Lapisan | Contoh di proyek ini |
|---|---|---|
| Sensor | L1 Persepsi | accelerometer 50–60 Hz, baterai |
| Edge computer | L1 (edge) | menghitung fitur, langkah, lompatan, dan aktivitas di HP |
| Aplikasi + aktuator | L4 Aplikasi | statistik pribadi & kelas, tantangan, getar, warna layar |

Laptop dosen menjalankan **L2 (broker MQTT)** dan **L3 (pemrosesan)**, lalu dibuka ke internet
lewat Cloudflare Tunnel. **Perangkat virtual** (simulator) menjalankan kode edge yang identik,
sehingga model dan dunia nyata bisa dicampur dalam satu sesi.

## 2. Arsitektur 4 lapisan

```mermaid
flowchart TB
  subgraph L4["L4 · Lapisan Aplikasi"]
    HPA["HP — tab Aplikasi<br/>statistik, tantangan,<br/>aktuator getar/warna"]
    PRJ["Dashboard proyektor<br/>grafik, leaderboard,<br/>visualisasi 4 lapisan"]
    DSN["Panel dosen<br/>sesi, tantangan,<br/>perintah, ekspor"]
  end
  subgraph L3["L3 · Lapisan Pemrosesan (server Node.js, laptop dosen)"]
    REG["Registri perangkat<br/>+ token"]
    VAL["Validasi skema (zod)<br/>+ rate limit"]
    AGG["Agregasi kelas<br/>(tiap 1 dtk)"]
    RUL["Mesin aturan<br/>(tantangan)"]
    DB[("SQLite")]
    API["REST API"]
  end
  subgraph L2["L2 · Lapisan Jaringan"]
    NET["WiFi kampus / 4G"]
    TUN["Cloudflare Tunnel<br/>HTTPS · WSS"]
    BRK["Broker MQTT (Aedes)<br/>auth · ACL · LWT"]
  end
  subgraph L1["L1 · Lapisan Persepsi + Edge"]
    HPS["HP — tab Sensor<br/>accelerometer → edge"]
    SIM["Perangkat virtual<br/>(penggerak di dalam server)"]
  end

  HPS -- "telemetri (ringkasan)" --> NET --> TUN --> BRK
  SIM -- "telemetri" --> BRK
  BRK --> VAL --> REG
  VAL --> AGG --> RUL
  AGG --> DB
  RUL --> DB
  AGG -- "statistik" --> BRK
  RUL -- "perintah / siaran" --> BRK
  BRK -- "WSS" --> HPA
  BRK -- "WSS (hanya baca)" --> PRJ
  DSN -- "HTTPS" --> API --> RUL
  API --> DB
```

**Satu HP muncul dua kali** di diagram (L1 dan L4) karena memang satu perangkat fisik memainkan
dua lapisan. Inilah poin pedagogis utamanya.

## 3. Komponen dan tanggung jawab

| Komponen | Lokasi | Tanggung jawab |
|---|---|---|
| `packages/shared` | dipakai semua | skema pesan (zod), pembentuk topik, algoritma edge, konstanta ambang |
| `apps/web` → `/hp` | browser HP | join, izin sensor, Wake Lock, pipeline edge, klien MQTT, UI Sensor & Aplikasi, aktuator |
| `apps/web` → `/proyektor` | browser laptop | dashboard hanya-baca, visualisasi aliran 4 lapisan |
| `apps/web` → `/dosen` | browser laptop | login, kelola sesi, tantangan, perintah, daftar perangkat, ekspor CSV |
| `apps/server` | laptop dosen | Fastify (HTTP + file statis), Aedes (MQTT over WS di `/mqtt`), auth/ACL, ingest, agregasi, aturan, SQLite |
| `apps/server/src/virtual` | laptop dosen | N perangkat virtual: sinyal sintetis → pipeline edge → ingest. Berjalan **di dalam proses server**, bukan klien MQTT terpisah, karena broker hanya menerima 300 koneksi (keputusan lead 3.9) |
| `scripts/start-kelas` | laptop dosen | jalankan server + `cloudflared` + tampilkan URL & QR |

Satu proses server, satu port (3000), satu URL publik: halaman web, REST API, dan MQTT berbagi
alamat yang sama, sehingga cukup satu tunnel.

## 4. Alur 1 — Bergabung dan mengirim telemetri

```mermaid
sequenceDiagram
  autonumber
  actor M as Mahasiswa
  participant HP as HP (PWA)
  participant CF as Cloudflare Tunnel
  participant S as Server (L3)
  participant B as Broker MQTT (L2)
  participant P as Proyektor (L4)

  M->>HP: pindai QR (URL berisi kode sesi)
  HP->>CF: POST /api/join {kode, nama, platform}
  CF->>S: diteruskan
  S->>S: cek kode sesi, saring nama,<br/>buat deviceId + token (hash disimpan)
  S-->>HP: {deviceId, token, sessionId, serverTime}
  M->>HP: ketuk "Izinkan sensor gerak"
  HP->>HP: requestPermission (iOS), Wake Lock
  HP->>B: CONNECT (user=deviceId, pass=token, LWT=offline)
  B->>S: authenticate → cocokkan hash token
  B-->>HP: CONNACK
  HP->>B: SUBSCRIBE perintah/siaran/statistik (dicek ACL)
  B->>P: status "online"
  loop setiap 2 detik
    HP->>HP: EDGE: 100–120 sampel → fitur → aktivitas
    HP->>B: PUBLISH telemetri (QoS 0, ±250 B)
    B->>S: authorizePublish (ACL) → validasi zod → rate limit
    S->>S: simpan jendela, perbarui agregat
  end
  loop setiap 1 detik
    S->>B: PUBLISH statistik + metrik
    B-->>HP: statistik kelas (tab Aplikasi)
    B-->>P: statistik + metrik lapisan
  end
```

## 5. Alur 2 — Tantangan (loop tertutup sampai aktuator)

```mermaid
sequenceDiagram
  autonumber
  actor D as Dosen
  participant DP as Panel dosen
  participant S as Server (mesin aturan)
  participant B as Broker
  participant HP as HP mahasiswa
  participant P as Proyektor

  D->>DP: "Tantangan: 10 lompatan, 60 detik"
  DP->>S: POST /api/dosen/sesi/{id}/tantangan
  S->>B: siaran {tantangan_mulai}
  B-->>HP: diterima semua HP
  HP->>HP: AKTUATOR: getar + layar oranye + kartu tantangan
  loop telemetri berisi "jumps"
    HP->>B: telemetri
    B->>S: progres += jumps
  end
  S->>S: progres ≥ 10 → catat urutan selesai
  S->>B: perintah ke HP itu {tantangan_selesai, peringkat 3}
  B-->>HP: AKTUATOR: getar pola "menang" + layar hijau
  S->>B: statistik (leaderboard)
  B-->>P: leaderboard diperbarui
  Note over S: waktu habis → siaran {tantangan_selesai}
```

Jenis tantangan MVP:

| Tipe | Berhasil jika | Sifat |
|---|---|---|
| `lompat_n` | perangkat mencapai N lompatan | individu, peringkat menurut waktu selesai |
| `langkah_n` | perangkat mencapai N langkah | individu |
| `semua_diam` | ≥ 90% HP online berstatus `diam` selama 10 detik berturut-turut | kolektif — seluruh kelas menang/kalah bersama |

Perangkat virtual **tidak ikut tantangan dan tidak masuk leaderboard**; datanya ditampilkan
terpisah (keputusan lead 3.9, K8 tetap berlaku).

## 6. Siklus hidup HP (state machine)

```mermaid
stateDiagram-v2
  [*] --> Gabung: buka URL dari QR
  Gabung --> IzinSensor: join berhasil (token disimpan di sessionStorage)
  Gabung --> Gabung: kode salah / nama ditolak
  IzinSensor --> Aktif: izin diberikan + MQTT tersambung
  IzinSensor --> TanpaSensor: izin ditolak / sensor tak ada
  TanpaSensor --> Aktif: hanya tab Aplikasi (penonton)
  Aktif --> Terputus: koneksi hilang
  Terputus --> Aktif: sambung ulang otomatis,<br/>kirim antrean (store-and-forward)
  Aktif --> Latar: layar mati / pindah aplikasi
  Latar --> Aktif: kembali ke halaman (sensor dilanjutkan)
  Aktif --> Selesai: siaran sesi_berakhir / dikeluarkan dosen
  Selesai --> [*]
```

**Store-and-forward**: saat terputus, HP menyimpan maksimal 30 jendela terakhir (±1 menit) di
memori dan mengirimkannya setelah tersambung kembali. Ini konsep IoT nyata untuk jaringan yang
tidak andal. Dashboard menampilkan berapa pesan yang terlambat dan berapa yang hilang (dari
nomor urut `seq`).

## 7. Pipeline edge (di HP dan perangkat virtual)

```mermaid
flowchart LR
  A["DeviceMotion<br/>accelerationIncludingGravity<br/>~50–60 Hz"] --> B["Buffer jendela<br/>berbasis waktu: 2000 ms"]
  B --> C["|a| = √(x²+y²+z²)<br/>per sampel"]
  C --> D["Fitur:<br/>rata-rata, std,<br/>peak_g, min_g,<br/>frekuensi dominan"]
  C --> E["Deteksi puncak<br/>→ langkah"]
  C --> F["Deteksi fase melayang<br/>(&lt;0,4 g) + puncak &gt;2 g<br/>→ lompatan"]
  D --> G["Klasifikasi aturan<br/>diam / jalan / lari /<br/>lompat / tidak_diketahui"]
  E --> G
  F --> G
  G --> H["Pesan telemetri<br/>±250 B (bukan ±4,8 KB)"]
```

Aturan klasifikasi awal (ambang dikalibrasi dengan rekaman HP asli di Fase 2, disimpan sebagai
konstanta di `packages/shared` agar mudah diubah dan didiskusikan di kelas):

| Urutan cek | Aktivitas | Syarat (draf) |
|---|---|---|
| 1 | `lompat` | detektor menghitung ≥ 1 lompatan (melayang < 0,4 g selama ≥ 100 ms, lalu > 2,0 g dalam 400 ms), **atau** di jendela itu min_g < 0,4 dan peak_g > 2,0 (pendaratan jatuh di jendela berikutnya) |
| 2 | `diam` | std \|a\| < 0,6 m/s² |
| 3 | `lari` | berirama (kejelasan ≥ 0,5) dan frekuensi dominan ≥ 2,3 Hz dan std > 3,0 m/s² |
| 4 | `jalan` | berirama (kejelasan ≥ 0,5) dan frekuensi dominan 1,2–2,3 Hz dan std > 0,8 m/s² |
| 5 | `tidak_diketahui` | selain di atas (mis. HP dikocok di tangan: tidak berirama, kejelasan ≤ 0,1) |

Syarat "berirama" ditambahkan di Fase 2 karena HP yang dikocok bisa punya std dan frekuensi
seperti jalan/lari; yang membedakan adalah irama yang teratur (`dom_kejelasan`). Celah yang
disadari: frekuensi > 2,3 Hz dengan std 0,8–3,0 (jalan sangat cepat) dan frekuensi < 1,2 Hz
menjadi `tidak_diketahui` sampai dikalibrasi dengan HP asli di Fase 5.

Hasil uji menyeluruh tugas 2.9 (sinyal sintetis, 50 benih × 5 aktivitas, laju 30–100 Hz,
jendela 1–5 dtk): akurasi 100%, dan hitungan langkah/lompatan tepat. Keterbatasan yang tercatat:
HP dikocok dengan derau dua kali lipat kadang (2,4% jendela) menjadi `lompat` lewat aturan
cadangan "min_g < 0,4 dan peak_g > 2,0 dalam satu jendela". Aturan cadangan ini dikalibrasi
dengan data HP asli di Fase 5 (mis. menambah syarat lama melayang).

`confidence` = "seberapa jauh dari garis batas":

1. Tiap syarat diberi skor margin s = (nilai − ambang) ÷ skala, dibatasi ke [−1, 1]; s ≥ 0 berarti
   terpenuhi (tepat di ambang dianggap lolos). Skala ada di `SKALA_KEYAKINAN` (`konstanta.ts`).
2. Skor kelas = skor syarat paling lemah. Lompatan yang sudah dihitung detektor memberi skor 1.
3. Kelas pertama (menurut urutan cek) dengan skor ≥ 0 dipilih: `confidence = 0,5 + 0,5 × skor`
   (0,5 tepat di ambang, 1 bila jauh).
4. `tidak_diketahui`: `confidence = 0,5 + 0,5 × jarak kelas terdekat dari lolos`.

### Pembentukan pesan telemetri (`PipelineEdge`, `packages/shared/src/edge/pipeline.ts`)

Setiap jendela yang selesai menghasilkan satu pesan telemetri, dengan aturan (disetujui di tugas 2.8):

- `steps = 0` bila aktivitas `lompat` atau `tidak_diketahui`, karena pada lompatan atau HP
  dikocok detektor langkah menghitung banyak langkah palsu. Detektor tetap memproses setiap
  jendela supaya keadaannya tidak terputus.
- `seq` naik 1 setiap pesan dan **tidak** kembali ke 0 saat pipeline di-reset (sensor berhenti
  atau layar mati), supaya server tidak salah membaca pesan hilang atau pesan ganda.
- `ts` = akhir jendela dalam ms epoch.
- Penjaga masukan (review 2.9): sampel dengan waktu di luar 0 sampai tahun 2100, sumbu
  |x|/|y|/|z| > 1000 m/s², atau melebihi 1000 sampel per jendela dibuang dan dihitung di `dibuang`.
  Jendela dengan kurang dari 8 sampel (mis. sisa sebelum layar mati) tidak dikirim.
- Angka dipotong (clamp) ke batas skema, lalu dibulatkan: `confidence`, `mag_*`, `peak_g`,
  `min_g` 2 desimal, `dom_freq_hz` 1 desimal. Klasifikasi tetap memakai angka presisi.
- `skor` tiap kelas dan `langkah_terdeteksi` (sebelum aturan `steps = 0`) hanya untuk tampilan
  edukatif di HP dan **tidak dikirim**.

Pengembangan lanjutan (di luar
MVP): mengganti aturan dengan model ML kecil (mis. k-NN) yang dilatih dari data kelas yang
diekspor.

## 8. Lapisan jaringan: topik MQTT dan ACL

Pola topik: `kelas/{sesi}/...`. Nilai `{sesi}` dan `{id}` wajib cocok dengan `^[a-z0-9]{8,16}$`,
sehingga tidak mungkin berisi wildcard `+`/`#` atau `/`.

| Topik | Arah | QoS | Retain | Isi |
|---|---|---|---|---|
| `kelas/{sesi}/perangkat/{id}/telemetri` | HP → server | 0 | tidak | ringkasan jendela 2 dtk |
| `kelas/{sesi}/perangkat/{id}/status` | HP → server | 1 | tidak | online/offline (juga dipakai sebagai LWT) |
| `kelas/{sesi}/perangkat/{id}/perintah` | server → HP | 1 | tidak | getar, warna, pesan, hasil tantangan, dikeluarkan, nama_diganti |
| `kelas/{sesi}/siaran` | server → semua | 1 | tidak | tantangan mulai/selesai, pengumuman, sesi berakhir |
| `kelas/{sesi}/statistik` | server → semua | 0 | **ya** | ringkasan kelas tiap 1 dtk |
| `kelas/{sesi}/metrik` | server → monitor | 0 | **ya** | angka per lapisan untuk visualisasi |

Hak akses (diperiksa di hook `authorizePublish` / `authorizeSubscribe` Aedes):

| Peran | Boleh PUBLISH | Boleh SUBSCRIBE |
|---|---|---|
| `perangkat` (HP & virtual) | `…/perangkat/{dirinya}/telemetri`, `…/perangkat/{dirinya}/status` | `…/perangkat/{dirinya}/perintah`, `kelas/{sesinya}/siaran`, `kelas/{sesinya}/statistik` |
| `monitor` (proyektor) | — (tidak ada) | `kelas/{sesinya}/#` (selalu QoS 0, D5) |
| `server` (internal, tidak lewat jaringan) | semua | semua |

Pemasangan (tugas 3.5, disetujui lead 02-12-2026), kode di `apps/server/src/mqtt/`:

- `acl.ts` berisi aturan di atas sebagai fungsi murni; `broker.ts` memasang Aedes di event
  `upgrade` server Fastify, hanya untuk path persis `/mqtt`.
- **CONNECT:** wajib *clean session*; `keepalive` 10–120 detik (0 berarti Last Will tak pernah
  terkirim); `clientId` = `username` = ID perangkat/monitor, jadi koneksi ulang menggantikan
  koneksi lama; Last Will hanya ke `…/perangkat/{dirinya}/status` tanpa retain.
- **CONNECT yang bentuknya ditolak** (bukan clean session, keepalive di luar 10–120, clientId ≠
  username, Last Will tidak sah) dijawab **CONNACK galat lalu soket ditutup** (3.10, temuan S-1,
  lead: Pilihan B): kode 2 untuk clientId ≠ username, 6 dari Aedes untuk keepalive 0 atau > 120,
  selain itu 5. Bentuk dicek **sebelum** token, jadi CONNECT cacat tidak pernah menggantikan koneksi
  lama ber-ID sama dan tidak dicatat `tolak_auth`. Dulu `preConnect` menjawab `false`; Aedes sudah
  mematikan timer batas waktu CONNECT sebelum `preConnect`, sehingga soket itu menggantung tanpa
  CONNACK sampai klien menyerah (dan batas 10 detik di bawah tidak berlaku untuknya).
- **Autentikasi:** perangkat yang dicabut atau sesi yang tidak `aktif` ditolak **sebelum** token
  dibandingkan. Penolakan untuk perangkat yang dikenal dicatat `tolak_auth` (hanya kode alasan).
- **Pelanggaran ACL saat publish** → klien langsung diputus + `tolak_acl`. Subscribe yang tidak
  sah cukup ditolak (granted `0x80`).
- **Batas koneksi:** upgrade WebSocket per IP 150 (+2/detik, ramah NAT kampus; semula 30),
  maks 300 koneksi sekaligus, maks 60 koneksi yang **belum login**, dan CONNECT harus selesai
  dalam 10 detik (review 3.5 S1/S2). Bila 60 koneksi belum-login sudah penuh, yang **paling lama**
  digusur, bukan koneksi baru yang ditolak; HP sah login dalam < 1 detik, jadi soket penyerang
  yang menggantung selalu tergusur lebih dulu (review ulang 3.5 S-A). Penggusuran baru terjadi
  setelah upgrade WebSocket diterima sah, jadi permintaan upgrade yang rusak tidak bisa menggusur
  siapa pun (3.5c, R-1). Batas 300 bisa diatur lewat opsi `maksKoneksiMqtt` supaya jawaban `503`
  bisa dites (3.5c, R-2b). Bila total 300 sudah penuh, koneksi baru langsung dijawab `503` tanpa
  menggusur. Ini diterima: perlu ±240 klien sudah login + 60 soket menggantung, dan soket itu
  tetap diputus batas waktu CONNECT 10 detik (review 3.5c, R-a). `Origin` tidak dicek karena autentikasi memakai token,
  bukan cookie.
- **Ukuran paket:** penjaga `mqtt/penjaga-paket.ts` membaca header setiap paket MQTT dan memutus
  koneksi bila panjangnya > 2 KB, **sebelum** pengurai Aedes menampungnya (review 3.5 T1).
- **Catatan peristiwa:** `tolak_auth` paling banyak 1× per menit per perangkat per alasan, dengan
  `berulang: n` = jumlah percobaan yang diredam sejak baris sebelumnya (review ulang 3.5 R-B).
  Pembersih tiap menit menulis sisa hitungan yang belum tercatat sebagai satu baris, lalu
  menghapus entrinya (3.5c, R-3; modul umum `keamanan/peredam-peristiwa.ts`). Jadi per perangkat
  per alasan paling banyak 1 baris per menit **ditambah** 1 baris sisa hitungan; `waktu` baris
  sisa = saat pembersih berjalan (hingga ±2 menit setelah percobaan terakhir);
  Last Will dari klien yang sudah dinonaktifkan server tidak dicatat sebagai `tolak_acl`.
- **Keluarkan / sesi berakhir:** server mengirim `dikeluarkan` / `sesi_berakhir` (QoS 1), lalu
  memutus klien ±2 detik kemudian. Publish setelah itu (termasuk Last Will) ditolak. Token
  monitor sesi itu ikut hangus.

### Ingest (tugas 3.6, disetujui lead 03-12-2026, K1–K6), kode di `apps/server/src/ingest/`

```mermaid
flowchart TD
  HP["HP: PUBLISH telemetri/status"] --> ACL{"authorizePublish:<br/>ACL + ukuran ≤ 1 KB"}
  ACL -->|langgar| PUTUS["putus + tolak_acl"]
  ACL -->|ok| R{"ember pesan per perangkat<br/>40, +2/dtk (K2)"}
  R -->|habis| B1["buang + tolak_rate"]
  R -->|ok| Z{"UTF-8 + JSON + zod<br/>+ |ts − jam server| ≤ 1 hari"}
  Z -->|gagal| B2["buang + tolak_skema<br/>(alasan + path saja)"]
  Z -->|ok| ING["potong langkah ≤ 4/dtk, lompatan ≤ 3/dtk (K3)<br/>lacak seq (K4), latensi (K6)"]
  ING --> Q["antrean memori (maks 10.000)"] -->|tiap 1 dtk| DB[("1 transaksi: jendela +<br/>terakhir_terlihat")]
  ING --> MEM["keadaan per perangkat di memori → statistik 3.7"]
  B1 & B2 -.-> F["authorizeForward: hanya payload yang lolos<br/>yang diteruskan ke proyektor"]
```

- **K1:** pesan gagal JSON/skema/`ts` **dibuang** dan dicatat `tolak_skema` `{alasan: json|skema|ts, path}`;
  koneksi tidak diputus (HP asli memakai skema zod yang sama, jadi HP dengan bug tidak terjebak
  sambung-ulang). Pesan yang dibuang tidak pernah sampai ke proyektor (`authorizeForward`).
- **K2:** ember pesan per perangkat kapasitas 40, isi ulang 2/detik (normal 0,5/detik;
  store-and-forward ≤ 30 jendela sekaligus). Kelebihan dibuang + `tolak_rate {alasan: pesan}`.
  Batas laju dicek **sebelum** `JSON.parse`.
- **K3 (B10):** langkah dan lompatan dibatasi menurut jam server: izin langkah 240 (+4/detik),
  lompatan 180 (+3/detik). Kelebihan dipotong; yang disimpan ke DB adalah angka setelah dipotong,
  dan dicatat `tolak_rate {alasan: langkah_dipotong | lompatan_dipotong, dipotong}`.
- **K4:** `seq` lebih besar dari sebelumnya → celahnya dihitung "hilang". `seq` mundur/ganda →
  disimpan, tetapi langkah/lompatannya **tidak** masuk total ("terlambat"). Pelacakan `seq`
  dimulai ulang pada setiap koneksi baru (HP yang dimuat ulang mulai dari seq 0).
- **K5:** status di DB ditentukan server: klien siap → `online`, putus tanpa koneksi pengganti →
  `offline`, pesan status → `latar`/`online`/`offline`. Peristiwa hanya ditulis bila status
  berubah. Koneksi lama dengan ID sama dinonaktifkan saat koneksi baru lolos autentikasi,
  sehingga Last Will-nya tidak menimpa status `online` (catatan B9).
- **K6:** `latensi_ms = diterima − (ts + clock_offset_ms)`, dibatasi 0–60.000; `null` bila HP
  belum mengirim `clock_offset_ms` di status `online`.
- `received_at`/`diterima_pada` dan `bytes_terkirim` (panjang payload) diisi server.
- Semua peristiwa penolakan memakai peredam (1 baris per menit per perangkat per alasan +
  baris sisa hitungan).
- Sesi berakhir: antrean ditulis, perangkat sesi menjadi `offline`, pesan retained
  `statistik`/`metrik` dihapus (payload kosong + retain). Sesi dihapus: baris antrean sesi itu
  dibuang supaya FK tidak menggagalkan satu batch. Server ditutup: sisa antrean ditulis.
- Total langkah/lompatan disimpan di memori. Sejak 3.7b (D6) total dipulihkan dari DB saat server
  menyala (`pulihkanTotal`), jadi restart di tengah kuliah tidak membuatnya kembali ke 0.

Perbaikan review keamanan 3.6 (disetujui lead 03-12-2026):

- **T1:** status di DB tetap diperbarui seketika, tetapi **baris peristiwa** status
  (`online`/`latar`/`offline`) paling banyak 1 per 30 detik per perangkat, dengan `berulang`.
- **T2:** selain ember biasa, ada **ember keras** per perangkat (200, +10/detik). Bila habis,
  koneksi diputus dan dicatat `tolak_rate {alasan: putus}`. Di bawah batas itu K1/K2 tetap
  berlaku (pesan dibuang, koneksi tetap).
- **T3:** celah `seq` > 1000 dianggap reset, tidak dihitung sebagai pesan hilang.
- **T5:** koneksi yang digantikan tidak langsung membuat `offline`; bila koneksi pengganti tidak
  siap dalam batas waktu CONNECT (10 detik), status menjadi `offline`.
- **T6:** saat server menyala semua perangkat diset `offline`; saat sesi berakhir semua perangkat
  sesi itu diset `offline` lewat SQL (juga yang tidak dikenal di memori).
- **T9:** galat tak terduga di ingest = gagal tertutup (pesan tidak diteruskan, dicatat ke log).
- Catatan (temuan tester): bila perangkat berganti status < 30 detik sebelum sesi berakhir, baris
  peristiwa `offline`-nya saat sesi berakhir bisa tidak tertulis (diredam lalu dilupakan). Status
  di DB tetap benar; peristiwa `sesi_berakhir` sudah menandai akhir semua perangkat.

Perbaikan review keamanan ulang 3.6 (disetujui lead 03-12-2026):

```mermaid
flowchart LR
  WS["WebSocket /mqtt"] --> PP{"penjaga paket per koneksi:<br/>≤ 2 KB, ember 300 paket +20/dtk (U3)"}
  PP -->|habis / terlalu besar| X["putus"]
  PP -->|ok, semua jenis paket| AE["Aedes"]
  AE -->|PUBLISH| AP["authorizePublish:<br/>ingest.terima, selesai 1× (U4)"]
  AP --> SEQ{"celah seq ≤ floor(selang / 500 ms) + 1<br/>dan ≤ 1000? (U1)"}
  SEQ -->|ya| H["hilang += celah"]
  SEQ -->|tidak| RS["dianggap reset"]
```

- **U1:** celah `seq` hanya dihitung "hilang" bila masuk akal menurut jam server: sejak telemetri
  sah terakhir paling banyak `floor(selang / JENDELA_MIN_MS) + 1` jendela (JENDELA_MIN_MS = 500),
  dan tetap paling banyak 1000 (T3). Celah lebih besar = reset. Tanpa ini, HP nakal yang melompat
  tepat 1000 tiap pesan bisa menaikkan "hilang" ±2000/detik. Di 3.7, persentase hilang per
  perangkat dibatasi 0–100 % dan nilai kelas memakai median.
- **U2:** `lupakanPerangkat` juga membuang hitungan peristiwa status yang tertunda milik perangkat itu.
- **U3:** penjaga paket menghitung **semua** paket MQTT per koneksi (termasuk SUBSCRIBE dan
  PINGREQ yang tidak lewat ember ingest): kapasitas 300, isi ulang 20/detik. Habis → koneksi diputus.
- **U4:** di `authorizePublish`, `selesai` dipanggil tepat satu kali di luar `try`. Log
  "galat ingest" paling banyak 1× per menit, dengan hitungan `berulang`.

Keputusan dan catatan untuk tugas berikutnya (disetujui lead 03-12-2026):

- **T4 (3.7):** total langkah, leaderboard, dan progres tantangan **hanya** dihitung dari keadaan
  server (`ingest`) dan disiarkan lewat `statistik`. Telemetri mentah yang diteruskan ke
  proyektor hanya untuk visual, tidak pernah dijumlahkan di dashboard.
- **T7 (3.7):** latensi kelas memakai median dan membuang outlier per perangkat
  (`clock_offset_ms` bisa diatur HP); `bytes_raw` dibatasi terhadap `n` (mis. ≤ n × 64).
- **T8 (3.8):** progres tantangan memakai ember sendiri yang **mulai dari 0** saat tantangan
  dimulai (mis. 3 lompatan/detik tanpa ledakan awal); izin awal ingest (240/180) tidak boleh
  dipakai untuk menyelesaikan tantangan dalam satu pesan.
- **Status online (3.7):** jumlah perangkat online dihitung dari kolom `perangkat.status`
  (diperbarui seketika), **bukan** dari daftar peristiwa (yang diredam 30 detik, T1).
- **T10 (3.9):** perangkat virtual yang terbit lewat `aedes.publish` harus lewat
  `ingest.terima` dan payload-nya didaftarkan ke daftar "lolos ingest"; `authorizeForward`
  tidak boleh dilonggarkan.

### Statistik dan metrik (tugas 3.7, disetujui lead 03-12-2026, D1–D6), kode di `apps/server/src/statistik/`

```mermaid
flowchart LR
  ING["ingest: keadaan per HP<br/>(total, aktivitas, hilang, latensi 20 terakhir)"] --> AGR
  DB[("perangkat.status")] -->|D1: hanya 'online'| AGR
  CNT["Penghitung per sesi (3.7a)<br/>pesan/byte masuk-keluar, ditolak,<br/>sampel, baris DB, waktu proses"] --> AGR
  AGR["Agregator tiap 1 dtk<br/>per sesi aktif"] -->|zod| ST["kelas/{sesi}/statistik<br/>QoS 0, retained"]
  AGR -->|zod| MT["kelas/{sesi}/metrik<br/>QoS 0, retained"]
```

- **D1:** `online.hp` = perangkat berstatus `online` di DB (bukan `latar`), belum dicabut.
- **D2:** leaderboard = total langkah, 5 teratas, nilai 0 tidak ditampilkan; nilai sama → peringkat
  sama (1, 1, 3). Saat tantangan berjalan (3.8) memakai angka tantangan.
- **D3:** `activities` hanya menghitung HP `online` dengan telemetri ≤ 10 detik terakhir.
- **D4:** `rejected` dan `late` adalah total sejak sesi mulai; angka lain per detik (dibagi lama
  selang sebenarnya).
- **D5 (3.7c):** langganan monitor dipaksa QoS 0, supaya balasan PUBACK tidak menguras ember paket
  U3 saat banyak HP sambung ulang (temuan S1).
- **D6:** saat server menyala, total langkah/lompatan per HP sesi aktif dipulihkan dari jumlah di
  tabel jendela (bisa sedikit lebih besar karena pesan "terlambat" ikut terjumlah).
- **T7:** latensi kelas p50/p95 dihitung dari median 20 latensi terakhir per HP; persentase hilang
  per HP dibatasi 0–100 %, nilai kelas = median.
- Perbaikan review 3.7a: **R1** galat penghitung tidak pernah mengganggu terima/tolak pesan;
  **R2** baris DB dihitung di luar blok simpan; **R3** sampel hanya dihitung untuk pesan baru dan
  `n` ≤ window_ms/1000 × 200 Hz; **R4** penghitung memakai urutan "terakhir dipakai" dan sesi yang
  sudah selesai tidak tercatat ulang.
- Perangkat virtual (3.9b): dihitung di `online.virtual`, `l1.devices`, dan angka lalu lintas L1/L2,
  tetapi tidak di `activities`, `total_steps`, leaderboard, latensi, dan persen hilang (hanya HP asli).
  `challenge` dan `rules_fired` diisi sejak 3.8b.

Catatan review keamanan 3.7b (keputusan lead 03-12-2026):

- **T1 (diterima):** pemulihan D6 ikut menjumlahkan baris "terlambat"; kenaikannya tetap dibatasi K3.
- **T2 (prosedur):** satu orang dengan banyak token bisa memenuhi leaderboard. Penanganan di kelas:
  dosen mengunci join setelah semua masuk dan mengeluarkan perangkat yang mencurigakan (perangkat
  yang dicabut otomatis hilang dari statistik).
- **T3 (diperbaiki di 3.7c):** semua panggilan penghitung, juga di ingest, dibungkus `hitungAman`.
- Catatan 3.7c (keterbatasan Aedes): SUBACK untuk monitor yang meminta QoS 1 tetap berisi 1, karena
  Aedes mengisi SUBACK dari permintaan klien sebelum `authorizeSubscribe` dipanggil. Pengiriman
  sebenarnya QoS 0 (D5 tetap berlaku); tes `it.fails` di broker.test.ts memberi tanda bila Aedes
  kelak memperbaikinya, ditambah tes biasa yang memeriksa nilai SUBACK sekarang (= 1) (R2).
- **R1 (review 3.7c):** pesan retained dari server **selalu QoS 0** (dipaksa di `terbitkan()`).
  Aedes mengirim retained ke pelanggan baru dengan QoS yang tersimpan, jadi retained QoS 1 akan
  membuat monitor membalas PUBACK lagi.
- **T4 (diterima):** `samples_per_s` masih bisa dibesar-besarkan dalam batas laju pesan; hanya
  angka tampilan.

### Tantangan, perintah, keluarkan massal, ganti nama (tugas 3.8, disetujui lead 03-12-2026, K1–K14)

```mermaid
flowchart LR
  DP["Panel dosen"] -->|"POST …/tantangan"| MT
  HP["HP: telemetri"] --> ING["ingest (K3 dipotong)"]
  ING -->|"telemetri baru, HP asli<br/>(dibungkus aman)"| MT["Mesin tantangan<br/>aturan/mesin-tantangan.ts"]
  MT -->|"plafon T8: ≤ 3 lompatan / 4 langkah per dtk<br/>sejak titik mulai, dari 0"| PR["progres per HP (memori)"]
  PR -->|"progres ≥ target"| A1["perintah tantangan_selesai {rank}"]
  AGR["Agregator tiap 1 dtk"] -->|"periksa: semua_diam + waktu habis"| MT
  MT -->|"selesai / batal"| A2["siaran tantangan_selesai"]
  MT --> AGR
  AGR -->|"challenge, leaderboard, rules_fired"| ST["statistik / metrik"]
  MT -->|"hanya saat HP selesai dan saat berakhir"| DB[("tantangan, hasil_tantangan")]
```

Pembagian kerja: **3.8a** mesin tantangan (modul murni, tanpa MQTT/DB) · **3.8b** penyambungan
(ingest, Agregator, broker, DB, `POST …/tantangan`) · **3.8c** `POST …/perintah` · **3.8d**
keluarkan massal + ganti nama.

- **K1 (T8):** progres tiap HP paling banyak 3 lompatan/detik (`lompat_n`) atau 4 langkah/detik
  (`langkah_n`) sejak **titik mulai** HP itu, mulai dari 0. Titik mulai = maks(mulai tantangan,
  telemetri pertama HP itu selama tantangan − 2 dtk). Kelebihan **dibuang**, tidak ditabung. Jadi
  izin awal ingest (240/180) tidak bisa menyelesaikan tantangan dalam satu pesan, juga oleh HP
  yang baru join di tengah tantangan. Angka yang masuk mesin adalah angka setelah dipotong K3,
  hanya dari telemetri baru (bukan "terlambat"). Paling cepat 10 lompatan tercapai ± 3,4 dtk.
- **K2 (D2):** leaderboard selama tantangan individu = HP yang selesai menurut urutan selesai
  (1, 2, 3, …), lalu sisanya menurut progres (nilai sama → peringkat sama). Nilai = progres
  (paling tinggi = target). Peringkat dihitung ulang dari posisi, jadi HP yang dikeluarkan tidak
  meninggalkan celah. `semua_diam` memakai leaderboard biasa (total langkah).
- **K3:** setelah tantangan berakhir, `challenge` langsung `null` dan leaderboard kembali ke total
  langkah; proyektor menampilkan hasil akhir dari statistik terakhir yang diterimanya.
- **K4:** `semua_diam` berhasil bila ≥ 90 % HP online (D1) berstatus diam (D3) selama `target` detik
  berturut-turut (dicek tiap 1 dtk), dengan minimal 1 HP online. Waktu habis → `success: false`.
  `completed` untuk `semua_diam` selalu 0.
- **K5:** satu tantangan per sesi: `409 tantangan_berjalan` / `409 tidak_ada_tantangan`.
- **K6:** progres hanya di memori; DB ditulis saat HP selesai dan saat tantangan berakhir (satu
  transaksi). Restart server atau sesi berakhir → tantangan berjalan menjadi `batal`.
- **K7:** `rules_fired` = total aturan yang terpicu sejak sesi mulai (HP selesai, `semua_diam`
  tercapai, waktu habis), seperti D4.
- **K8:** hanya HP asli yang ikut dihitung; di 3.9 diputuskan tetap begitu (perangkat virtual tidak ikut tantangan).
- **K9:** perintah `to: "semua"`: `getar`/`warna` dikirim per HP (QoS 1 ke tiap HP aktif); `pesan`
  dikirim sebagai **siaran `pengumuman`** (satu pesan) — contoh *unicast vs broadcast*.
- **K10 (B5):** ember per tujuan 1/detik + ember per sesi 30/menit → `429` + `Retry-After`.
  `tantangan_selesai` dari server tidak dibatasi (paling banyak 1 per HP per tantangan).
- **K11:** `POST /api/dosen/sesi/{id}/keluarkan-massal {device_ids}` (≤ 100 ID, semua milik sesi
  `{id}`; yang sudah dikeluarkan dilewati) → `{removed, skipped}`. Cabut + peristiwa dalam satu
  transaksi, lalu diputus. Pilihan "join antara jam X–Y" disusun panel menjadi daftar ID.
- **K12:** `PATCH /api/dosen/perangkat/{id} {nickname}`: skema `namaPanggilan` + saringan kata
  kasar + kerangka unik (`400 nama_tidak_pantas`, `409 nama_dipakai` tanpa akhiran otomatis,
  `409 sudah_dikeluarkan`), lalu perintah baru `nama_diganti {nickname}` ke HP itu.
- **K13:** ganti nama tidak dicatat sebagai peristiwa (tanpa migrasi). Peristiwa `perintah` hanya
  menyimpan `{type, to: semua|satu, jumlah}`, tanpa isi teks.
- **K14:** pekerjaan memakai branch di folder repo utama (bukan worktree terpisah), seperti 3.6–3.7.
- Asumsi yang disetujui: `POST tantangan mulai` → `201 {id, kind, target, ends_at}`, `batal` →
  `204`; perintah → `200 {sent}`; perintah ke HP offline tetap dikirim (QoS 1 tanpa sesi
  tersimpan, jadi bisa hilang); galat mesin tantangan tidak pernah mengganggu ingest (gagal
  tertutup, seperti `hitungAman`).

Keputusan review keamanan 3.8a (lead, 03-12-2026), dikerjakan di 3.8b:

- **S1 (diterima):** skrip palsu dengan token sah bisa menempel plafon 3/4 per detik dan menang
  dari HP jujur; server tidak bisa memeriksa sensor. Penanganan di kelas: kunci join + keluarkan.
  Penanda "progres selalu tepat di plafon" untuk panel dosen ditunda ke Fase 6.
- **S2:** mesin menyimpan daftar perangkat yang dikeluarkan per sesi; telemetri dari ID itu
  diabaikan (juga yang masih dalam perjalanan), dan hasil di DB hanya ditulis untuk perangkat
  yang belum dicabut.
- **S4:** `semua_diam` hanya bisa berhasil bila HP online ≥ setengah jumlah HP online saat
  tantangan dimulai (dan ≥ 1). Gangguan satu HP iseng diterima; ditangani dengan keluarkan.
- **R1:** plafon tidak pernah negatif dan progres tidak pernah turun bila jam server mundur.
- **R2 (diterima):** jendela store-and-forward dari sebelum tantangan bisa ikut terhitung, tetap
  di bawah plafon K1.
- **R3:** plafon diambil dari konstanta K3 ingest (`BATAS_LOMPATAN`/`BATAS_LANGKAH`), satu sumber.

**Kewajiban penyambung (S3, R4)**, kode di `mqtt/broker.ts`, `statistik/agregator.ts`,
`ingest/layanan-ingest.ts`, `rute/dosen.ts`:

1. Ingest memanggil kait `padaTelemetri` hanya untuk telemetri sah yang **baru**, dengan angka
   setelah dipotong K3; galat kait ditelan dan tidak mengubah hasil terima.
2. ID perangkat dan sesi berasal dari koneksi yang lolos autentikasi/ACL, bukan dari isi pesan.
   Broker hanya meneruskan perangkat `jenis = 'hp'` yang belum dicabut dan memang milik sesi itu.
3. Nama untuk leaderboard dibangun ulang tiap detik dari HP asli yang belum dicabut, jadi ganti
   nama (K12) langsung tampil dan nama lama hilang.
4. Keluarkan (tunggal dan massal) memanggil `lupakanPerangkat(sesi, id)` di ingest dan mesin,
   **setelah** token dicabut di DB.
5. Sesi berakhir dan sesi dihapus memanggil `selesaiSesi`: tantangan berjalan menjadi `batal`
   (DB hanya ditulis bila sesi masih ada; tanpa siaran sendiri karena `sesi_berakhir` sudah cukup).
6. Saat server menyala, tantangan `berjalan` sisa proses lama dicatat `batal` (K6).
7. Agregator memanggil `periksa()` dengan angka kelas putaran ini, lalu mengisi `challenge` dan
   leaderboard **sebelum** statistik diterbitkan (tantangan yang baru berakhir langsung tampil
   `null`); galat mesin tidak menghentikan siaran statistik biasa.
8. Aksi `hp_selesai` → perintah `tantangan_selesai {rank}` lalu baris `hasil_tantangan`; aksi
   `berakhir` → siaran `tantangan_selesai` (+ `success` untuk `semua_diam`) lalu satu transaksi
   status + hasil + peristiwa. Pesan ke HP dikirim lebih dulu; galat DB hanya dicatat ke log.

Keputusan review keamanan 3.8b (lead, 04-12-2026, "setuju semua"), dikerjakan sebelum 3.8c:

- **R-1:** saat tantangan berakhir, baris `hasil_tantangan` milik HP yang dikeluarkan setelah selesai
  ikut dihapus (dalam transaksi yang sama). Peringkat sisanya tidak diurut ulang (bisa 1, 3), karena
  peringkat itu sudah dikirim ke HP.
- **R-2:** `POST …/tantangan` (mulai dan batal berbagi satu ember) paling banyak 1× per 2 detik per
  sesi → `429 terlalu_sering` + `Retry-After`. Permintaan yang salah (400/404/409) tidak memakan jatah.
- **R-3:** galat kait tantangan ditangkap di broker; lognya diredam 1× per menit (dengan `berulang`).
- **R-4:** galat publish siaran/perintah tantangan hanya dicatat ke log, jadi DB tetap ditulis dan
  rute tidak menjawab 500 untuk tantangan yang sudah berjalan.
- **R-5:** `hasil_tantangan` hanya ditulis bila perangkat belum dicabut **dan** satu sesi dengan
  tantangannya (pertahanan lapis kedua di SQL).

Keputusan rinci 3.8c perintah (lead, 04-12-2026):

- **P1:** jawaban `200 {sent}` = jumlah pesan MQTT yang diterbitkan: getar/warna ke `semua` = satu
  perintah per HP aktif (termasuk yang offline), `pesan` ke `semua` = 1 siaran `pengumuman`, ke
  satu HP = 1. Angka ini memperlihatkan beda *unicast* dan *broadcast* di kelas.
- **P2:** tujuan tunggal hanya HP asli milik sesi itu; ID yang tidak ada, milik sesi lain, atau
  virtual → `404 perangkat_tidak_ditemukan`; sudah dikeluarkan → `409 sudah_dikeluarkan`.
  Ditinjau ulang di 3.9: tetap berlaku.
- **P3:** peristiwa `perintah` berisi `{type, to: semua|satu, jumlah}`; `perangkat_id` = HP
  tujuan untuk perintah tunggal, `null` untuk `semua`.
- **P4:** galat publish yang dilaporkan Aedes belakangan (lewat callback) juga dicatat ke log.
- K10: `semua` punya ember tujuannya sendiri. Kedua ember diintip dulu lalu diambil bersama, jadi
  permintaan yang ditolak satu ember tidak memakan jatah ember lain. Permintaan 400/404/409 tidak
  memakan jatah. Panel dosen (Fase 7) menampilkan `429` dengan menunggu `Retry-After`, tanpa
  mengulang otomatis.

Keputusan review keamanan 3.8c (lead, 07-12-2026, "setuju semua"):

- **R-A:** topik `…/perangkat/{id}/perintah` tidak diteruskan ke monitor/proyektor, walaupun
  langganannya `kelas/{sesi}/#`; hanya HP pemiliknya yang menerima (gagal tertutup untuk klien
  tanpa konteks). Pesan dosen ke satu HP jadi tidak terbaca di layar kelas. Siaran tetap diteruskan.
- **R-B (B6):** teks yang tampil ke kelas (`teksTampil`: pesan dosen, pengumuman, judul sesi) wajib
  memuat minimal satu huruf/angka/tanda baca/simbol yang terlihat dan tidak boleh diawali tanda
  kombinasi, jadi teks seperti `͏` tidak tampil sebagai pengumuman kosong.

Keputusan temuan review R-A/R-B (lead, 07-12-2026, "setuju semua"), dikerjakan sebelum 3.8d:

```mermaid
sequenceDiagram
  participant S as Server (antrean terbit)
  participant B as Aedes
  participant K as HP / proyektor
  S->>B: siaran tantangan_selesai (no. 10, QoS 1)
  Note over S: publish berikutnya menunggu callback<br/>atau setImmediate (mana yang lebih dulu)
  B->>K: siaran (10)
  S->>B: statistik (no. 11, QoS 0)
  B->>K: statistik (11)
```

- **Temuan 1 (antrean terbit):** semua publish server lewat satu antrean di `terbitkan()`. Aedes
  memberi nomor urut saat publish dipanggil, tetapi paket QoS 1 baru diteruskan setelah satu langkah
  async; tanpa antrean, statistik QoS 0 pada tick yang sama sampai lebih dulu dan *dedupe* Aedes
  membuang siaran `tantangan_selesai` (waktu habis / `semua_diam`) untuk klien yang berlangganan
  keduanya. Publish berikutnya dimulai setelah callback Aedes **atau** `setImmediate`, mana yang lebih
  dulu, jadi antrean tidak pernah menunggu soket HP yang lambat (`drainTimeout` Aedes 60 dtk).
  Galat publish selalu lewat callback (bawaan: dicatat ke log), tidak pernah dilempar dari antrean.
  Catatan review: publish yang dipicu dari dalam `authorizePublish` (telemetri → `hp_selesai`) tetap
  bisa kalah urut dari telemetri HP itu untuk monitor; aman karena perintah tidak diteruskan ke
  monitor (R-A). Bila kelak telemetri memicu **siaran** langsung, siaran itu harus ditunda dulu
  (mis. `setImmediate`). `dikeluarkan`/`sesi_berakhir` bisa terlambat sedikit bila antrean panjang
  (mis. getar ke 300 HP); keamanan tetap terjaga karena token/sesi sudah dicabut lebih dulu.
- **Temuan 2:** `authorizeForward` meneruskan perintah hanya bila peran klien `perangkat` **dan** ID
  perangkat serta sesinya sama dengan topik (lapis kedua di belakang ACL subscribe).
- **Temuan 3 (diterima, B6):** U+1D159 (not musik kosong) dan U+FDFD (ligatur Arab sangat lebar) masih
  lolos `teksTampil`. Hanya dosen yang bisa menulis teks ini, jadi risikonya diterima.

Keputusan rinci 3.8d (lead, 07-12-2026, "setuju semua"):

```mermaid
flowchart TD
  D["Panel dosen"] -->|"POST …/keluarkan-massal {device_ids}"| V{"sesi aktif? 1–100 ID?<br/>semua HP asli sesi ini?"}
  V -->|"tidak"| E["400 / 404 / 409<br/>tidak ada yang berubah"]
  V -->|"ya"| T["1 transaksi: cabut + peristiwa<br/>(yang sudah dicabut dilewati)"]
  T --> K["per HP: dikeluarkan, lupakan, putus<br/>(galat satu HP tidak menghentikan yang lain)"]
  K --> R["200 {removed, skipped}"]
```

- **Keluarkan massal:** ID yang tidak ada, milik sesi lain, atau virtual → **seluruh** permintaan
  `404 perangkat_tidak_ditemukan`. Sesi sudah selesai → `409 sesi_sudah_selesai`. ID ganda dihitung
  sekali, daftar kosong → `400`. `removed`/`skipped` berupa angka. Tanpa batas laju (hanya dosen).
- **Keluarkan tunggal** memakai transaksi yang sama (tetap `204` / `409 sudah_dikeluarkan`).
- Langkah MQTT per HP dibungkus: galat satu HP dicatat ke log, HP lain tetap diputus, dan koneksi
  HP itu sendiri tetap diputus (`finally` di `keluarkanPerangkat`).
- **Ganti nama (K12):** hanya HP asli; sesi sudah selesai → `409`; boleh mengganti ke nama yang
  kerangkanya sama dengan nama sendiri (mis. "Rina" → "rina"). HP yang offline bisa tidak menerima
  `nama_diganti`; leaderboard tetap memakai nama baru.
- ~~Beda yang disengaja: keluarkan tunggal tetap berlaku untuk perangkat virtual dan sesi yang
  sudah selesai.~~ Dihapus di 3.9 (P4): keluarkan tunggal kini mengikuti aturan massal.

### Riwayat, ekspor CSV, perangkat virtual (tugas 3.9, disetujui lead 07-12-2026, P1–P10)

```mermaid
flowchart LR
  D["Panel dosen"] -->|"POST …/virtual {count}"| R["baris perangkat jenis=virtual<br/>(tanpa token yang bisa login)"]
  G["Penggerak (Fase 4) / tes"] -->|"telemetri"| V["terbitkan virtual"]
  V --> I{"ingest.terima<br/>(ember, zod, K3, seq)"}
  I -->|"gagal"| X["dibuang"]
  I -->|"lolos"| L["lolosIngest + antrean terbit"] --> P["proyektor<br/>(authorizeForward tidak dilonggarkan)"]
  I --> S["statistik: online.virtual, metrik L1/L2"]
  I -.->|"hanya bila SIMPAN_VIRTUAL=1"| DB[("jendela_aktivitas")]
```

Pembagian kerja: **3.9a** buat/hapus virtual · **3.9b** jalur telemetri virtual · **3.9c** riwayat ·
**3.9d** ekspor CSV · **3.9e** daftar perangkat untuk panel dosen.

- **P1:** di 3.9 dibangun "pintu masuk" virtual di server (buat, hapus, jalur telemetri). Pembangkit
  sinyal (`buatSinyal` → `PipelineEdge`) dikerjakan di Fase 4, di dalam proses server. Klien MQTT
  terpisah tidak bisa mencapai 1000 perangkat (batas 300 koneksi dan 150 per IP).
- **P2 (K8 tetap):** perangkat virtual tidak ikut tantangan dan leaderboard; tidak dihitung di
  `activities` dan `total_steps`, tetapi dihitung di `online.virtual` dan metrik L1/L2.
- **P3 (P2 3.8c tetap):** perintah, ganti nama, dan keluarkan massal ke perangkat virtual →
  `404 perangkat_tidak_ditemukan`. Perangkat virtual hanya dikelola lewat `…/virtual`.
- **P4:** keluarkan tunggal = aturan massal: virtual → `404`, sesi selesai → `409 sesi_sudah_selesai`.
- **3.9a buat/hapus:** `POST …/sesi/{id}/virtual {count: 1–1000}` → `201 {created, total}`; paling
  banyak 1000 virtual aktif dan 3000 baris virtual per sesi (termasuk yang dihapus) →
  `409 batas_virtual` tanpa membuat sebagian; `DELETE …/virtual` → `200 {removed}` (semua virtual
  aktif sesi itu). Sesi selesai → `409`. Nama `sim-0001` dst. (melanjutkan nomor baris), kerangka
  `virtual:<id>` sehingga tidak pernah bentrok dengan nama HP. Satu peristiwa ringkas per
  permintaan (`gabung` / `dikeluarkan`, `perangkat_id` null, detail `{jenis: "virtual", jumlah}`),
  tanpa migrasi. `token_hash` bukan hash sah, dan autentikasi broker menolak `jenis = 'virtual'`
  dengan alasan `virtual` sebelum token dibandingkan.
- **Review keamanan 3.9a (lead, 07-12-2026):** **R1** nama HP yang tampak seperti nama perangkat
  virtual ditolak `400 nama_tidak_pantas` saat join dan ganti nama (`namaTampakVirtual` di
  `keamanan/nama.ts`). Syarat: nama memuat angka atau pemisah (spasi - _ .), dan kerangkanya =
  "sim" + hanya bentuk kerangka angka. Angka dibandingkan dalam bentuk kerangka (O = 0, l/I = 1,
  rn = m), jadi `sim-0007`, `Sim 7`, `S1m-OO07`, `sim-OOOl`, `Simo 2`, dan `Sirno 7` ditolak;
  "Simon", "Simo", "SimOOOl" tetap boleh. Akibatnya HP kedua bernama Sim/Simo/Simi tidak diberi
  akhiran ("Simo2" tampak virtual) dan dijawab `409 nama_dipakai`. Teks HP di Fase 7 untuk galat ini
  sebaiknya netral ("Nama ini tidak bisa dipakai, pilih nama lain"). Panel 3.9e tetap menampilkan
  kolom `jenis`. **R2** `POST`/`DELETE …/virtual` berbagi satu ember 1×/detik per sesi →
  `429 terlalu_sering` + `Retry-After`; permintaan 400/404/409 tidak memakan jatah.
- **3.9b telemetri virtual (T10):** lewat `ingest.terima` + `lolosIngest` + antrean terbit;
  diteruskan ke proyektor; tidak disimpan ke DB kecuali `SIMPAN_VIRTUAL=1`; tanpa peristiwa status
  per perangkat (penolakan `tolak_*` tetap dicatat dengan peredam). Setelah server restart
  perangkat virtual tetap tercatat tetapi offline (sejak 4.2: penggerak meng-online-kan lagi). Antarmuka untuk penggerak Fase 4 di
  `LayananMqtt`: `virtualOnline(sesi, ids)` / `virtualOffline(sesi, ids)` (status DB, tanpa
  peristiwa) dan `terbitkanVirtual(sesi, id, telemetri)` → `{ok}` atau `{ok: false, alasan}`
  (`bukan_virtual`, `json`, `ukuran` > 1 KB, `galat` bila DB/ingest gagal, atau alasan ingest);
  ketiganya tidak pernah melempar, juga saat DB gagal (review 3.9b, temuan 2). Saat sesi berakhir,
  virtual di-offline-kan dalam satu UPDATE tanpa baris peristiwa (temuan 1). Tiap pesan
  dicek ke DB: hanya perangkat virtual yang belum dihapus milik sesi aktif itu. Identitas ingest
  diberi tanda `virtual` oleh server; kait tantangan tidak dipanggil (K8). Payload yang lolos
  diterbitkan dengan Buffer yang sama yang didaftarkan di `lolosIngest` (lewat antrean terbit, QoS 0).
  Sejak 3.10 (S-2) Buffer itu adalah salinan dengan `battery: null`, untuk HP maupun virtual: hanya
  salinan yang didaftarkan lolos, jadi payload asli (berisi baterai) tidak pernah diteruskan.
  Ukuran byte di metrik tetap ukuran kiriman asli HP.
  **Syarat penggerak Fase 4 (review 3.9b, temuan 3–5):** panggil `virtualOnline` dulu sebelum
  `terbitkanVirtual`; selalu di bawah batas K3 dan ember 2 pesan/detik per perangkat (penolakan
  `tolak_*` diredam per perangkat, jadi 1000 virtual yang salah bisa menulis ±1000 baris/menit);
  hentikan perangkat yang mendapat `pesan`/`putus`; sebar waktu kirim (jitter), jangan serentak,
  supaya siaran QoS 1 dosen tidak antre di belakang 1000 telemetri; `virtualOnline` untuk banyak ID
  sebaiknya dibungkus satu transaksi.
- **P5 riwayat:** `?bucket_s=` 10/30/60/300 (bawaan 60), paling banyak 1000 kotak (lebih → `400`).
  Per kotak: jumlah jendela per aktivitas, perangkat aktif, langkah, lompatan, pesan, byte
  mentah/terkirim, rata-rata latensi. Hanya HP asli yang belum dikeluarkan, ditambah penanda
  tantangan. Berlaku untuk sesi aktif dan selesai.
- **Rincian 3.9c (lead, 07-12-2026, Q1–Q5):** semua kotak dikirim, kotak kosong = 0 (Q1); waktu
  `t_s`/`start_s`/`end_s` relatif terhadap awal sesi, `start`/`end` absolut (Q2); tanpa batas laju
  (Q3); semua tantangan termasuk yang batal (Q4); lebih dari 1000 kotak → `400
  terlalu_banyak_kotak`, tanpa pelebaran otomatis (Q5). Waktu kotak = `diterima_pada` (jam server).
- **Kinerja riwayat (opsi A, lead 07-12-2026):** query DB sinkron, jadi selama query berjalan
  server (termasuk broker MQTT) tertahan. Kasus terberat 100 HP × 3 jam (540 ribu jendela) butuh
  ±2 detik di laptop dosen. Karena itu kotak yang sudah berakhir ≥ 30 detik lalu disimpan di memori
  per (sesi, `bucket_s`) (`CacheRiwayat` di `rute/riwayat.ts`, paling banyak 32 entri); permintaan
  berikutnya hanya menghitung kotak terbaru (±10 ms). Kotak terakhir selalu dihitung ulang.
  Simpanan dibuang saat HP dikeluarkan (tunggal/massal) dan saat sesi dihapus. Permintaan
  **pertama** di sesi panjang (atau setelah server restart) tetap ±2 detik; panel Fase 6 sebaiknya
  tidak memanggil riwayat lebih sering dari perlu. Tes kinerja 540 ribu jendela (±40 dtk) tidak ikut
  `npm test`; jalankan dengan `UJI_KINERJA=1` saat mengubah query atau simpanan riwayat.
- **Review keamanan 3.9c (aman untuk merge, tanpa temuan tinggi/sedang):** **R1** mengeluarkan satu
  HP membuang simpanan **semua** `bucket_s` sesi itu, jadi catatan untuk Fase 6: panel hanya
  meminta `bucket_s` yang sedang ditampilkan dan tidak langsung meminta ulang setelah keluarkan.
  **R2** bila jam laptop dimundurkan, jendela baru bisa jatuh ke kotak yang sudah tersimpan
  sehingga grafik kurang hitung (hanya ketepatan angka, bukan kebocoran data). Diperbaiki (lead
  07-12-2026): `CacheRiwayat` membuang semua simpanan bila jam lebih kecil daripada permintaan
  sebelumnya, lalu memakai jam baru sebagai acuan. Sisa batas: jam yang mundur lalu menyusul lagi
  sebelum ada permintaan riwayat tidak terdeteksi. **R3** setiap jalur pencabutan HP yang baru wajib memanggil
  `CacheRiwayat.lupakan` (dicatat di komentar repositori); saat ini satu-satunya jalur adalah
  `keluarkanPerangkat` (tunggal dan massal).
- **P6–P8 ekspor CSV:** label `p01…pNN` dibagikan acak **baru setiap ekspor**. Kolom: `perangkat,
  jenis, t_detik, seq, aktivitas, keyakinan, langkah, lompatan, mag_rata, mag_std, frek_dominan,
  puncak_g, min_g, bytes_mentah, bytes_terkirim, latensi_ms`. Tanpa nama, ID asli, platform,
  baterai (C13), `ts_perangkat`, dan jam absolut; HP yang dikeluarkan tidak ikut. Koma + titik
  desimal (RFC 4180, UTF-8), nama file `sesi-<id>.csv`, dikirim per potongan, satu ekspor sekaligus
  (`429` bila sedang berjalan).
- **Rincian 3.9d (lead, 07-12-2026, Q1–Q5):** `t_detik` = detik sejak sesi dibuat dengan 3 desimal
  (jam server `diterima_pada`, tidak pernah negatif) (Q1); lebar label mengikuti jumlah perangkat,
  paling sedikit 2 digit (`p01`, atau `p001…p120`) (Q2); label hanya untuk perangkat yang punya
  data di file, jadi nomornya tidak bolong (Q3); HP dan virtual satu deret label, dibedakan kolom
  `jenis` (virtual hanya ada bila `SIMPAN_VIRTUAL=1`) (Q4); satu ekspor di seluruh server →
  `429 ekspor_berjalan` + `Retry-After: 5`, untuk sesi aktif maupun selesai (Q5). Label diacak
  dengan Fisher–Yates + `crypto.randomInt`.
  **Cara kerja** (`rute/ekspor.ts`): foto awal sekali (batas id jendela + daftar perangkat →
  label), lalu baris diambil 5000 per potongan, urut (`diterima_pada`, id), dilanjutkan dari baris
  terakhir yang terkirim; di antara potongan `setImmediate` memberi giliran broker MQTT. Iterator
  better-sqlite3 tidak dibiarkan terbuka di antara potongan karena koneksi DB menolak query lain
  selama iterator terbuka. Isi file mengikuti foto awal: jendela yang masuk sesudahnya tidak ikut,
  HP yang dikeluarkan di tengah ekspor tetap ikut sampai file selesai. Kunci dilepas saat aliran
  ditutup (selesai, klien memutus, atau galat). `HEAD` dijawab header saja tanpa kunci dan query
  (Fastify menguras aliran untuk HEAD). Tidak ada teks dari mahasiswa di file, jadi tidak ada
  risiko formula Excel (CSV injection). Bila sesi dihapus di tengah ekspor, aliran diputus dengan
  galat (sebelum tiap potongan sesi dicek), supaya file yang terpotong tidak tampak utuh.
  **Review keamanan 3.9d (aman untuk merge, tanpa temuan tinggi/sedang):** **R1/R2** klien yang
  berhenti membaca (tab macet, laptop tidur) bisa menahan kunci ekspor selamanya → diperbaiki:
  `aliranDiawasi` memutus unduhan yang tidak meminta potongan baru selama 2 menit
  (`BATAS_MACET_EKSPOR_MS`), sekaligus jaring pengaman bila Fastify tidak pernah membaca aliran.
  **Info:** peserta bisa mengenali barisnya sendiri lewat `seq`/`t_detik`, dan dua ekspor sesi yang
  sama bisa dicocokkan barisnya (label beda, isi sama); tidak ada identitas di file. Batas sisa: bila sesi lain yang memegang id jendela
  terbesar dihapus selama ekspor, jendela baru bisa mendapat id ≤ batas dan ikut terekspor.
- **P9:** `GET …/sesi/{id}/perangkat` untuk panel dosen (tanpa `token_hash`).
- **Rincian 3.9e (lead, 07-12-2026, Q1–Q5):** HP dan virtual aktif dalam satu daftar dengan kolom
  `kind` (Q1); HP yang dikeluarkan tetap tampil dengan `removed_at`, virtual yang dihapus tidak
  (Q2); kolom: platform, status, bergabung, terakhir terlihat, aktivitas terakhir, langkah,
  lompatan, % hilang, median latensi; tanpa baterai (C13) (Q3); urut bergabung, tanpa paging dan
  tanpa batas laju (Q4); sesi selesai boleh dibaca, semua offline (Q5).
  **Cara kerja** (`rute/perangkat.ts`): baris tabel `perangkat` + keadaan ingest di memori →
  `susunDaftarPerangkat`, yang menulis setiap kolom satu per satu (daftar putih), jadi
  `token_hash` dan kerangka nama tidak mungkin ikut. Angka langsung `null` bila memori kosong:
  HP belum mengirim sejak server menyala, HP dikeluarkan (memorinya dilupakan), atau sesi selesai
  (memori sesi dibuang). Akibatnya panel tidak menampilkan langkah untuk sesi yang sudah selesai;
  angka itu tetap ada di riwayat dan ekspor CSV. Satu query per permintaan (paling banyak ±100 HP +
  3000 baris virtual), tanpa membaca `jendela_aktivitas`.
  **Review keamanan 3.9e (aman untuk merge, tanpa temuan tinggi/sedang):** **Low** query dan JSON
  ±3000 baris berjalan sinkron di proses yang sama dengan broker, jadi catatan Fase 7: panel meminta
  daftar paling cepat tiap 2–3 detik (atau memakai data MQTT), bukan terus-menerus. **Info** panel
  merender nama dengan `{{ }}` (bukan `v-html`) dan memeriksa jawaban dengan
  `skemaDaftarPerangkatJawaban`; `status` HP aktif diambil dari kolom DB.
- **P10:** tes soket yang kadang ETIMEDOUT diselidiki di 3.10. Hasil: kedua gejala ("klien harus
  tersambung" dan `connect ETIMEDOUT`) adalah satu gangguan, yaitu koneksi TCP loopback dari klien
  ke server tes di proses yang sama kadang tidak dijawab sistem operasi (Windows menyerah setelah
  ±21 dtk). Muncul sesekali, lebih sering saat run lambat; tidak bisa dipancing dengan beban CPU,
  `npm ci`, atau proses tes paralel. Keputusan lead (Q3): tanpa retry; bila gate merah hanya karena
  gejala ini, jalankan ulang file itu sendiri lalu gate.
- **Batas waktu HTTP (3.10, S-3):** `requestTimeout` 30 dtk (bawaan Fastify 0 = tanpa batas), supaya
  klien yang mengirim body sangat lambat tidak menahan soket. Upgrade WebSocket MQTT tidak terkena.
- **Setelah server restart / catatan pemakaian (3.10, temuan tester I1–I6 dan review S-5–S-7):**
  status semua perangkat `offline`, tantangan berjalan dicatat `batal`, total langkah dipulihkan
  dari DB. Yang **hilang** karena hanya di memori: login dosen, token monitor, kunci join (join
  terbuka lagi, jadi kunci ulang bila perlu), `rules_fired`, hitungan ditolak/terlambat. Retensi
  7 hari hanya berjalan saat server **menyala**; sesi yang lupa diakhiri tetap `aktif` dan
  menghalangi sesi baru (`409`) sampai diakhiri. Bila 100 HP menyambung ulang serentak, batas 60
  soket belum-login bisa menggusur sebagian handshake: PWA Fase 5 wajib memakai jeda acak
  (*jitter*). Token monitor yang kedaluwarsa (8 jam) tidak memutus proyektor yang sudah tersambung.
  **Untuk Fase 7 (keputusan lead Q4 3.10):** putus monitor kedaluwarsa di `bersihkanBerkala`,
  `autoPong: false` di WebSocketServer, hapus sesi besar per potongan bila uji beban
  menunjukkan lambat, dan `npm audit --omit=dev` di CI (manual 3.10: 0 kerentanan).
- **Struktur kode (3.10, K-4, hanya dicatat):** `mqtt/broker.ts` (±1050 baris) bisa dipecah per
  bagian (virtual, tantangan, perintah, autentikasi/upgrade) dan `rute/dosen.ts` (±720 baris)
  menjadi pagar/login + kelola sesi/perangkat. Dipertimbangkan sebelum Fase 4 menambah kode.

### Penggerak perangkat virtual (tugas 4.2, rencana Fase 4 disetujui lead 08-12-2026)

Kode di `apps/server/src/virtual/`: `perilaku.ts` (satu perangkat) dan `penggerak.ts` (semua
perangkat). Aktif hanya bila server dijalankan lewat `main.ts`.

- Tiap 1 detik daftar perangkat virtual sesi aktif dicocokkan dengan DB: yang baru di-online-kan
  (satu transaksi per sesi), yang dihapus atau sesinya berakhir berhenti.
- **Mengubah catatan 3.9b:** setelah server restart, perangkat virtual sesi aktif online dan
  bergerak lagi dengan sendirinya.
- Satu jendela 2 detik per perangkat; kiriman disebar ke 20 giliran @100 ms. Bila server tersendat
  atau jam diubah, giliran yang terlewat dilewati, tidak dikejar.
- Perangkat yang pesannya ditolak ingest dihentikan sampai server dinyalakan ulang.
- Aktivitas: diam 40 %, jalan 35 %, lari 15 %, lompat 8 %, dikocok 2 %; berganti tiap 10–40 detik.
- **Skrip dosen (4.3):** `npm run virtual -- tambah <n> | hapus | status` bekerja pada sesi aktif;
  `sesi "<judul>"` membuat sesi baru (ditolak bila masih ada yang aktif) dan mencetak kode gabung.
  Kata sandi dan port dari `.env`; alamat selalu `127.0.0.1` (tidak bisa diatur), pengalihan ditolak,
  logout setelah selesai. Server yang `HOST`-nya alamat lain tidak bisa dijangkau skrip ini.
  Dari review keamanan 4.3 (tiga temuan rendah, diperbaiki): skrip menolak berjalan bila Node memakai
  proxy; kata sandi baru dikirim setelah `/api/info` dijawab seperti server kelas (tidak melindungi
  dari program yang sengaja meniru); jawaban rusak dan karakter kendali tidak diteruskan ke terminal.

Mengapa QoS berbeda? Telemetri boleh hilang sesekali (akan ada yang baru 2 detik lagi), jadi
QoS 0 hemat. Perintah dan siaran harus sampai, jadi QoS 1. Ini bahan diskusi langsung tentang
*trade-off* keandalan vs beban jaringan.

### Halaman HP (tugas 5.1), kode di `apps/server/src/rute/web.ts`

Server menyajikan hasil `npm run build` (`apps/web/dist`) di `/hp`, `/assets/*`, manifest, dan ikon:
satu rute per berkas, dibaca ke memori saat menyala (tanpa wildcard). Halaman memakai CSP tanpa
`unsafe-inline` dan `unsafe-eval`. Tanpa hasil build, server tetap menyala dan `/hp` menjawab `503`.

## 9. REST API (L3)

| Metode & path | Akses | Fungsi |
|---|---|---|
| `GET /api/info` | publik | nama sesi aktif, URL publik (untuk QR), waktu server |
| `POST /api/join` | publik, rate limit | gabung sesi dengan kode + nama panggilan → token |
| `POST /api/dosen/login` · `/logout` | publik (login dibatasi 5×/menit; keduanya cek Origin) | login panel dosen → cookie; logout selalu 204 |
| `GET /api/dosen/sesi` | dosen | daftar sesi (termasuk kode join dan status kunci join) |
| `POST /api/dosen/sesi` | dosen | buat sesi baru (kode 6 karakter otomatis); 409 bila masih ada sesi aktif |
| `POST /api/dosen/sesi/{id}/kunci-join` | dosen | kunci/buka join `{locked}` (disimpan di memori) |
| `POST /api/dosen/sesi/{id}/ganti-kode` | dosen | kode join baru; HP yang sudah bergabung tidak terpengaruh |
| `POST /api/dosen/sesi/{id}/akhiri` | dosen | akhiri sesi → siaran `sesi_berakhir` |
| `DELETE /api/dosen/sesi/{id}` | dosen | hapus sesi beserta seluruh datanya |
| `POST /api/dosen/sesi/{id}/tantangan` | dosen | mulai (`201 {id, kind, target, ends_at}`) / batalkan (`204`) tantangan; `409 tantangan_berjalan`, `409 tidak_ada_tantangan`, `409 sesi_sudah_selesai` (3.8b); `429` bila lebih dari 1× per 2 dtk per sesi (R-2) |
| `POST /api/dosen/sesi/{id}/perintah` | dosen | kirim getar/warna/pesan ke `semua` atau satu HP → `200 {sent}`; `404 perangkat_tidak_ditemukan`, `409 sudah_dikeluarkan`, `409 sesi_sudah_selesai`, `429` (1/dtk per tujuan, 30/menit per sesi) (3.8c) |
| `POST /api/dosen/perangkat/{id}/keluarkan` | dosen | cabut token, kirim perintah `dikeluarkan`, putuskan koneksi (204; 409 bila sudah dikeluarkan); sejak 3.9: virtual → `404`, sesi selesai → `409 sesi_sudah_selesai` |
| `POST /api/dosen/sesi/{id}/virtual` | dosen | `{count}` 1–1000 → `201 {created, total}`; `409 batas_virtual` (1000 aktif / 3000 baris), `409 sesi_sudah_selesai`, `429` (POST+DELETE 1×/dtk per sesi) (3.9a) |
| `DELETE /api/dosen/sesi/{id}/virtual` | dosen | hapus semua perangkat virtual aktif → `200 {removed}`; `409 sesi_sudah_selesai`, `429` (3.9a) |
| `POST /api/dosen/sesi/{id}/keluarkan-massal` | dosen | `{device_ids}` 1–100 HP sesi ini → `200 {removed, skipped}`; satu ID asing → `404 perangkat_tidak_ditemukan` (tidak ada yang berubah); `409 sesi_sudah_selesai` (3.8d, K11) |
| `PATCH /api/dosen/perangkat/{id}` | dosen | ganti nama panggilan HP asli `{nickname}` → `200 {device_id, nickname}` + perintah `nama_diganti`; `400 nama_tidak_pantas`, `404 perangkat_tidak_ditemukan`, `409 nama_dipakai` / `sudah_dikeluarkan` / `sesi_sudah_selesai` (3.8d, K12) |
| `GET /api/dosen/sesi/{id}/perangkat` | dosen | `200` daftar HP + virtual aktif (`kind`, status, aktivitas, langkah, lompatan, % hilang, latensi) + `counts`; HP yang dikeluarkan tampil dengan `removed_at`; tanpa `token_hash`/baterai; sesi aktif dan selesai (3.9e) |
| `GET /api/dosen/sesi/{id}/riwayat` | dosen | `?bucket_s=` 10/30/60/300 (bawaan 60) → `200` kotak waktu (jumlah jendela per aktivitas, HP, langkah, lompatan, pesan, byte, latensi) + penanda tantangan; hanya HP asli yang belum dikeluarkan; `400 bucket_tidak_valid` / `terlalu_banyak_kotak` (> 1000) (3.9c) |
| `GET /api/dosen/sesi/{id}/ekspor.csv` | dosen | `200 text/csv` unduhan `sesi-<id>.csv`: jendela aktivitas dengan label acak `p01…` (tanpa nama, ID, baterai, jam absolut), HP yang dikeluarkan tidak ikut, dikirim per potongan; `429 ekspor_berjalan` bila ekspor lain sedang berjalan (3.9d) |
| `POST /api/dosen/monitor-token` | dosen | token MQTT hanya-baca untuk proyektor (sesi aktif; di memori, 8 jam, maks 5 per sesi) |

## 10. Keamanan dan privasi (ringkas)

```mermaid
flowchart LR
  X["Penyerang / mahasiswa iseng"] -->|"tebak kode sesi"| J["/api/join<br/>rate limit per IP + kode 6 karakter<br/>(≈ 887 juta kombinasi)"]
  X -->|"palsukan HP lain"| A["ACL: publish hanya ke topik sendiri<br/>token 256-bit, hash SHA-256"]
  X -->|"banjiri pesan"| R["rate limit 40 pesan, +2/dtk/perangkat<br/>payload maks 1 KB → putus"]
  X -->|"pesan rusak / XSS"| V["validasi zod + escape di UI<br/>nama disaring"]
  X -->|"masuk panel dosen"| L["kata sandi .env + cookie httpOnly/Secure<br/>+ batas 5 percobaan/menit"]
  X -->|"intip data"| P["tanpa data mentah, tanpa NIM/email,<br/>hapus sesi satu tombol, retensi 7 hari"]
```

- Semua penolakan (ACL, skema, rate limit) dicatat di tabel `peristiwa` dan **tampil di
  dashboard proyektor**, sehingga keamanan pun terlihat sebagai bagian dari sistem IoT.
- Di balik Cloudflare Tunnel semua koneksi tampak berasal dari `127.0.0.1`. Rate limit per IP
  memakai header `CF-Connecting-IP`, dan header itu hanya dipercaya bila koneksi memang datang
  dari tunnel lokal. Di balik Tailscale (`PROXY_MODE=tailscale`) yang dipakai `X-Forwarded-For`
  (tahap 5.4b, [rencana-5.4b.md](rencana-5.4b.md)).
- Detail model ancaman: [.claude/agents/security-reviewer.md](../.claude/agents/security-reviewer.md).

### Daftar periksa keamanan Fase 3 (server)

Berasal dari review keamanan skema REST (tugas 2.3). Setiap butir wajib dicentang sebelum
Fase 3 dianggap selesai.

```mermaid
flowchart LR
  D["Panel dosen"] -->|"POST perintah {to}"| C1{"B1: perangkat milik<br/>sesi ini & aktif?"}
  C1 -->|tidak| T["tolak 404"]
  C1 -->|ya| C2{"B5: batas frekuensi<br/>perintah"}
  C2 -->|lewat| T2["tolak 429"]
  C2 -->|ok| P["topik dibentuk dari<br/>session_id di DB"] --> BRK["Broker MQTT"]
```

- [ ] **B1 Perangkat lintas sesi (tinggi):** saat dosen mengirim perintah ke satu perangkat
  (`to: "<id>"`), server memastikan perangkat itu milik sesi `{id}` dan masih aktif. Topik
  dibentuk dari `session_id` yang tersimpan di DB lewat helper `topik.ts`. Parameter path
  `{id}` divalidasi dengan `idEntitas`.
- [ ] **B2 Token tidak bocor:** token dibuat dengan `crypto.randomBytes(32)`. DB hanya
  menyimpan hash SHA-256-nya, dan pembandingan memakai `timingSafeEqual`. Logger memakai
  `redact` untuk `token`, `password`, dan `cookie`, dan body/response tidak dicatat. Jawaban
  `/api/join` memakai header `Cache-Control: no-store`. Hook `authenticate` di Aedes tidak
  mencatat kata sandi. Tabel `peristiwa` hanya menyimpan kode galat dan path field, tidak
  pernah nilai masukan (jangan aktifkan `reportInput` zod).
- [ ] **B3 Rate limit join:** dibatasi per IP (`CF-Connecting-IP` hanya dari tunnel lokal) dan
  per kode yang sudah dinormalisasi. Jumlah perangkat per sesi juga dibatasi (mis. 100).
  Desain pemasangan (review 3.2 T7–T9, disetujui lead 01-12-2026; dikerjakan di 3.3/3.4):
  - ±60 HP sering keluar lewat satu NAT kampus, jadi ember join per IP dibuat **longgar**
    (kapasitas 150, isi ulang 2/detik), ditambah **ember global untuk join gagal** (kode salah).
    Ember kedua per `sesi_id` dipakai hanya setelah kode ditemukan di DB.
  - Login dosen: permintaan dari `localhost` (soket loopback tanpa header CF) tidak kena batas
    per IP; ditambah **ember global untuk login gagal**, supaya mahasiswa tidak bisa mengunci
    login dosen dari IP NAT yang sama.
  - Kunci ember hanya dari nilai yang sudah divalidasi atau berasal dari server (IP dari
    `ipKlien`, `sesi_id` dari DB, `device_id` setelah autentikasi) — jangan pernah string
    mentah dari klien. `bersihkan()` dipanggil tiap menit (`setInterval(...).unref()`).
    `tungguMs` bisa `Infinity`; ubah dulu sebelum dipakai di header `Retry-After`.
  - Tambahan review ulang 3.2 (disetujui lead 01-12-2026):
    - Ember global join gagal hanya berkurang setelah kode **terbukti salah**, dan tidak pernah
      menghalangi kode yang benar. Kalau menghalangi, banjir kode salah bisa memblokir semua join.
    - Login dosen dari `localhost` juga lolos dari ember global login gagal, supaya dosen di
      laptop tidak pernah terkunci.
    - Batas per IP yang longgar berarti satu mahasiswa bisa mengisi penuh sesi (100 perangkat)
      dalam satu ledakan. Penangkalnya ada di panel dosen: **kunci join**, **ganti kode join**,
      dan **keluarkan perangkat secara massal** (mis. semua yang join dalam rentang waktu tertentu).
  - **Pemasangan join (tugas 3.4, disetujui lead 02-12-2026), kode di `rute/join.ts`:**
    ember per IP 150 (+2/detik); ember global join gagal 300 (+1/detik); ember per `sesi_id`
    120 (+1/detik); kuota 100 HP aktif dan 300 baris HP per sesi (`403 sesi_penuh`). Join
    tidak memerlukan header `Origin` (tanpa cookie, jadi tidak ada risiko CSRF), dan
    `localhost` tidak dibebaskan dari batas (perangkat virtual dibuat di server, bukan lewat join).
  - **Catatan jujur tentang ember global join gagal:** karena ember ini tidak pernah menghalangi
    kode yang benar, saat ember habis penyerang tetap bisa membedakan kode benar (201) dari kode
    salah (429). Jadi ember ini hanya meredam banjir tebakan dan memberi peringatan di log
    ("pertimbangkan ganti kode join"). Pelindung utamanya adalah ruang kode ±887 juta ditambah
    ember per IP: satu IP selama 2 jam kuliah hanya bisa mencoba ±14.400 kode (peluang tepat
    ±0,002%). Disetujui lead 02-12-2026 tanpa ember gagal per IP.
  - **Perbaikan review 3.4 (disetujui lead 02-12-2026):**
    - Ember per sesi hanya **diintip** sebelum join dan baru berkurang setelah join **berhasil**.
      Join yang gagal (nama tidak pantas, nama dipakai, sesi penuh) tidak menguras ember ini.
      Kalau tidak, satu orang yang tahu kode bisa membuat join sekelas macet tanpa jejak di panel.
      Sekarang pengurasan hanya bisa dilakukan dengan join sungguhan, yang terlihat di panel
      dan dibatasi kuota.
    - Perangkat baru dan peristiwa "gabung" disimpan dalam **satu transaksi**, jadi tidak ada
      perangkat "hantu" yang memakai nama dan kuota tanpa pernah menerima token.
    - Peringatan "batas global join gagal" dan "batas join per sesi" ditulis ke log paling
      banyak **1× per menit** per jenis, tanpa kode dan tanpa IP.
    - Angka ±14.400 tebakan di atas berlaku **per blok IPv6 /64**, bukan per orang. Penyerang
      yang punya banyak blok (mis. satu /48 dari layanan tunnel IPv6 gratis) bisa mencoba jauh
      lebih banyak. Penangkalnya: dosen **mengganti kode join** saat log menampilkan peringatan
      batas global. Hal ini diterima untuk MVP.
  - Jangan memakai `trustProxy` / `X-Forwarded-For` Fastify. README Fase 7: jangan menjalankan
    proxy dev atau penerus port ke LAN saat kelas berlangsung, karena koneksi lewat proxy
    tampak dari loopback dan header CF palsu ikut dipercaya.
- [ ] **B4 Nama:** keunikan nama dan saringan kata kasar dicek pada **"kerangka" nama**, bukan
  pada string mentah: NFKC → huruf kecil → buang aksen (NFD lalu hapus `\p{M}`) → petakan
  huruf Latin yang mirip (mis. `ı`→`i`, `ʙ`→`b`, `ɑ`→`a`). Jadi "Budı", "ʙudi", dan "Búdi"
  dianggap sama dengan "Budi" (review 2.9, C7).
  Tambahan review 3.2 (disetujui 01-12-2026): huruf nama dibatasi ke daftar putih ASCII +
  Latin-1 + Latin Extended-A di skema `namaPanggilan`; kerangka juga menyatukan I/l/1, O/0,
  rn/m, vv/w dan membuang spasi serta `- _ .`; kerangka disimpan di kolom `nama_kerangka`
  dengan UNIQUE per sesi di antara perangkat yang belum dicabut (migrasi 002 dan 003). Saringan kata kasar mengecek per kata, dengan kata
  satu huruf berurutan digabung dulu ("a.s.u" → "asu"). Kodenya ada di `keamanan/nama.ts`.
  Saat join (tugas 3.4), nama yang bentrok diberi akhiran angka 2–99 oleh `pilihNamaUnik`;
  setiap calon nama dicek ulang dengan skema `namaPanggilan` dan saringan kata kasar.
  Catatan untuk panduan dosen (review 3.4, temuan 6): mahasiswa yang tahu kode bisa "memesan"
  nama teman lebih dulu, sehingga teman itu mendapat "Rina2". Dosen cukup mengeluarkan
  perangkat pemesan; nama milik perangkat yang dikeluarkan langsung bebas dipakai lagi (migrasi 003).
  Sejak 3.9a (R1), nama yang tampak seperti perangkat virtual (`sim-0007`) juga ditolak `nama_tidak_pantas`.
- [ ] **B5 Aktuator:** jumlah perintah dibatasi, mis. 1 per detik per tujuan dan 30 per menit.
  HP memberi jeda minimal 1 detik antar perintah warna, warna tidak berkedip lebih dari
  3×/detik (risiko kejang fotosensitif), dan ada tombol "matikan aktuator".
- [ ] **B6 Tampilan:** nama, judul, dan teks dirender sebagai teks biasa (`{{ }}`, tanpa
  `v-html`), dan nama memakai CSS `unicode-bidi: isolate`. Nama tampil persis seperti isian
  mahasiswa (keputusan lead 01-12-2026; tanpa nama samaran otomatis). Teks dari dosen wajib
  memuat minimal satu karakter terlihat (`[\p{L}\p{N}\p{P}\p{S}]`) dan tidak diawali tanda
  kombinasi, supaya pesan yang hanya berisi U+034F/U+FE0F tidak tampil kosong (review 2.9, N1).
- [ ] **B7 Endpoint dosen:** semua `/api/dosen/*` mewajibkan cookie sesi (`httpOnly`, `Secure`,
  `SameSite=Strict`), dan endpoint yang mengubah data mengecek header `Origin` (pertahanan CSRF).
  *(Dikerjakan di 3.3; diperkuat setelah review 3.3, disetujui 02-12-2026.)*
  - **Pagar rute (Q1):** semua rute `/api/dosen*` wajib didaftarkan di plugin dosen
    (`rute/dosen.ts`, prefix `/api/dosen`). `pagarRuteDosen()` di akar aplikasi membuat server
    **gagal menyala** bila ada rute `/api/dosen*` di luar plugin itu. Tes pagar memastikan setiap
    rute dosen selain `/login` dan `/logout` menjawab `401` tanpa cookie.
  - **Sabuk pengaman (R1/R2, disetujui 02-12-2026):** alamat permintaan diperiksa dalam beberapa
    tafsiran sekaligus (huruf kecil, `%xx` diurai, `//` dirapatkan, `http://host` dari URL bentuk
    absolut dibuang, dan `../` baik yang belum maupun sudah diselesaikan). Bila salah satu
    tafsiran menuju `/api/dosen`, permintaan ke `/api/dosen*` yang ditangani
    rute selain rute plugin dosen (mis. rute parametrik `/api/:x/…` atau wildcard `/*` untuk PWA
    di Fase 7) dijawab `404`. `ruteDosen()` menolak berjalan bila pagar belum dipasang. Opsi
    router Fastify (`caseSensitive`, `ignoreTrailingSlash`, `ignoreDuplicateSlashes`) dibekukan
    oleh tes; mengubahnya perlu review keamanan.
  - Sesi yang ditutup oleh migrasi 004 mendapat `selesai_pada = dibuat_pada`, sehingga sesi lama
    (> 7 hari) langsung terhapus oleh retensi saat server menyala (catatan review 3.3, I2).
  - **Satu sesi aktif (Q2):** dijamin database lewat indeks unik parsial `satu_sesi_aktif`
    (migrasi 004); bentrok dijawab `409 sesi_aktif_masih_ada`.
  - **Logout (Q3):** tidak menuntut cookie yang sah (selalu `204` dan menghapus cookie), tetapi
    `Origin` tetap dicek.
  - **Log (Q4):** setiap login gagal dicatat `warn` (tanpa kata sandi dan IP mentah). Saat ember
    global login gagal habis, ada `warn` tambahan: login lewat tunnel ditolak sementara.

Catatan pemakaian panel dosen (untuk README Fase 7, review 3.3 Q4):

- Buka panel di laptop lewat `http://localhost:PORT` dengan Chrome, Edge, atau Firefox. Safari
  versi lama bisa menolak cookie `Secure` di `http://localhost`, sehingga login tidak tersimpan.
- Login dari laptop (localhost) bebas batas laju. Bila login lewat tablet/HP (tunnel) dijawab
  `429`, tunggu sebentar atau login dari laptop.
- Jangan menjalankan proxy, port forwarding, atau ngrok ke laptop selama kelas: server
  menganggap permintaan dari soket lokal tanpa penanda proxy (`CF-Connecting-IP`,
  `X-Forwarded-For`, `Tailscale-Funnel-Request`) sebagai dosen di mesin server sendiri.
- URL quick tunnel berubah setiap kali tunnel dijalankan ulang; perbarui `PUBLIC_URL` di `.env`
  dan jalankan ulang server. Jangan pernah mengizinkan semua `*.trycloudflare.com` sebagai Origin.

Butir tambahan dari review keamanan Fase 2 (tugas 2.9, temuan C2):

- [x] **B8 ACL MQTT** *(dikerjakan di 3.5, `mqtt/acl.ts`)*: perangkat hanya boleh publish ke `…/perangkat/{dirinya}/telemetri` dan
  `…/status`. Publish ke `…/perintah` miliknya sendiri ditolak, flag `retain` dari perangkat
  ditolak, dan topik Last Will ikut dicek dengan aturan yang sama. Subscribe hanya ke string
  topik yang persis milik sesinya; filter berisi `+`, `#`, atau `$SYS` ditolak. `{sesi}` di
  topik wajib sama dengan sesi pemilik token. Jenis topik diambil dari `uraiTopik()`, lalu
  skema dari `skemaUntukJenis()`.
- [ ] **B9 Ukuran pesan:** server WebSocket memakai `maxPayload` ±4 KB. Panjang byte payload
  dicek (≤ `UKURAN_MAKS_PAYLOAD`) **sebelum** `toString()`/`JSON.parse`; pelanggaran → koneksi
  diputus. `bodyLimit` Fastify kecil (mis. 4 KB). *(3.5: `maxPayload` 4 KB dan cek panjang byte
  di `authorizePublish` sudah dipasang; 3.6: UTF-8 ketat + `JSON.parse` + zod setelah cek
  panjang byte dan batas laju.)*
  **Penting (review 3.5 T1):** `maxPayload` hanya membatasi SATU pesan WebSocket, bukan satu
  paket MQTT. Pesan-pesan disambung menjadi satu aliran, dan pengurai MQTT akan menampung paket
  sebesar yang diklaim headernya (hingga ±256 MB) sebelum login. Karena itu ada penjaga ukuran
  paket (≤ 2 KB) di antara WebSocket dan Aedes.
  Catatan lanjutan dari review 3.5 (dikerjakan di tugas yang disebut):
  - **3.6:** saat sesi berakhir, hapus pesan retained `statistik`/`metrik` (publish payload
    kosong dengan `retain: true`). Last Will "offline" dari koneksi lama yang digantikan tidak
    boleh menimpa status "online" dari koneksi baru.
  - **Fase 5:** klien MQTT memakai keepalive 30–60 detik (Cloudflare memutus WebSocket yang diam
    ±100 detik), berhenti menyambung ulang setelah menerima `dikeluarkan`, `sesi_berakhir`, atau
    CONNACK kode 5, dan memakai jeda bertambah + acak (*backoff + jitter*).
  - **Fase 6–7:** token monitor setara "baca semua topik sesi". Jangan taruh di URL atau QR yang
    tampil di proyektor; simpan di memori/`sessionStorage`.
- [ ] **B10 Waktu:** urutan pesan, rate limit, total langkah/lompatan untuk tantangan, dan
  `received_at` memakai **jam server**. `ts` dari HP hanya untuk menghitung latensi dan ditolak
  bila selisihnya dengan jam server lebih dari ±1 hari. Total langkah per perangkat dibatasi
  menurut waktu server sejak pesan sebelumnya (mis. ≤ 4 langkah/detik), karena edge tidak bisa
  dipercaya penuh. `clock_offset_ms` dari pesan status dipakai **hanya** untuk latensi HP itu
  sendiri (K6/T7): HP yang berbohong hanya merusak latensinya sendiri, dibatasi 0–60 dtk, dan
  metrik kelas memakai median per HP. Urutan, batas laju, dan total tetap memakai jam server
  (teks diselaraskan di 3.10, S-8).

Catatan untuk Fase 4/5: panggil `PipelineEdge.tambah()` di dalam `try/catch` di handler
`devicemotion` dan di loop simulator, supaya galat tak terduga tidak menghentikan pengiriman.
Laju sampel perangkat virtual divalidasi zod (mis. 10–100 Hz).

## 11. Kapasitas yang ditargetkan

| Besaran | Target |
|---|---|
| HP asli per sesi | 60 |
| Perangkat virtual | hingga 1000 |
| Pesan masuk | ±530/detik (1060 perangkat × 0,5 pesan/dtk) |
| Penulisan DB | batch tiap 1 detik dalam satu transaksi |
| Latensi HP → proyektor | < 1 detik (median) |

Satu proses Node.js dengan SQLite (mode WAL) cukup untuk angka ini. Batas sebenarnya akan
dibuktikan dengan uji beban di Fase 7.
