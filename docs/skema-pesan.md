# Skema Pesan MQTT dan REST

> Status: **Disetujui lead project (Fase 1, 30-11-2026)**
> Di Fase 2, setiap skema di sini menjadi skema `zod` di `packages/shared/src/skema/`, yang
> dipakai bersama oleh server, HP, dan simulator.

## Aturan umum

- Format **JSON UTF-8**. Setiap pesan memiliki `"v": 1` (versi skema) agar bisa berevolusi.
- Waktu (`ts`) dalam **milidetik epoch**, memakai jam pengirim.
- Ukuran maksimum payload: **1 KB** untuk pesan dari perangkat. Pesan lebih besar akan ditolak
  dan koneksi diputus.
- Field yang tidak dikenal **ditolak** (`strict`) agar tidak ada data "selundupan".
- Nama field memakai `snake_case` bahasa Inggris (konvensi umum IoT). Nilai enum berbahasa
  Indonesia karena tampil ke mahasiswa.

## 1. Telemetri — `kelas/{sesi}/perangkat/{id}/telemetri` (HP → server, QoS 0)

```json
{
  "v": 1,
  "seq": 128,
  "ts": 1764480000000,
  "window_ms": 2000,
  "n": 104,
  "activity": "jalan",
  "confidence": 0.82,
  "steps": 4,
  "jumps": 0,
  "mag_mean": 10.41,
  "mag_std": 1.93,
  "dom_freq_hz": 1.84,
  "peak_g": 1.42,
  "min_g": 0.71,
  "battery": 0.7,
  "bytes_raw": 4992
}
```

| Field | Tipe | Batas | Arti |
|---|---|---|---|
| `seq` | int | ≥ 0 | nomor urut jendela; celah = pesan hilang (pengukuran keandalan L2) |
| `ts` | int | 0 – 1 Jan 2100 | akhir jendela, jam HP |
| `window_ms` | int | 500–5000 | panjang jendela |
| `n` | int | 1–1000 | jumlah sampel di jendela (≈ laju sampling sensor) |
| `activity` | enum | `diam` `jalan` `lari` `lompat` `tidak_diketahui` | hasil klasifikasi edge |
| `confidence` | number | 0–1 | keyakinan klasifikasi |
| `steps` | int | 0 – ⌈window_ms/250⌉ | langkah di jendela ini (2000 ms → maks 8) |
| `jumps` | int | 0 – ⌈window_ms/300⌉ | lompatan di jendela ini (2000 ms → maks 7) |
| `mag_mean`, `mag_std` | number | 0–200 | statistik \|a\| (m/s²) |
| `dom_freq_hz` | number | 0–25 | frekuensi dominan gerakan |
| `peak_g`, `min_g` | number | 0–20 | \|a\| maksimum/minimum dalam satuan g |
| `battery` | number \| null | 0–1 | level baterai **dibulatkan ke 0,1** (privasi), `null` bila browser tidak mendukung (iOS) |
| `bytes_raw` | int | ≥ 0 | perkiraan ukuran data mentah jendela ini, jika dikirim apa adanya |

**Privasi baterai** (review 2.9, C13): level baterai yang presisi bisa dipakai sebagai "sidik
jari" untuk mengenali HP yang sama antar sesi. Karena itu nilainya dibulatkan ke 0,1 di HP,
**tidak ditampilkan di proyektor**, dan **tidak ikut ekspor CSV**. Sejak tugas 3.10 (temuan S-2)
server juga yang menegakkannya: telemetri yang diteruskan ke pelanggan (proyektor) selalu memuat
`"battery": null` (kolom tetap ada supaya pesan lolos skema), dan nilai yang disimpan di DB
dibulatkan lagi ke 0,1 oleh server. Ringkasan kelas (mis. jumlah HP dengan baterai ≤ 0,2), bila
kelak dibutuhkan, harus dihitung server, bukan oleh proyektor.

**Aturan kewajaran** (review keamanan 2.9). HP yang curang lewat klien MQTT buatan sendiri tidak
bisa mengklaim angka yang mustahil. Aturan ini sama dengan perilaku pipeline edge:

- `steps` ≤ ⌈window_ms / 250⌉ (jarak minimal antar langkah 250 ms), dan `jumps` ≤ ⌈window_ms / 300⌉;
- `steps = 0` bila `activity` adalah `lompat` atau `tidak_diketahui`;
- `jumps > 0` hanya bila `activity` adalah `lompat`;
- `min_g ≤ peak_g`.

Pesan yang melanggar ditolak dan dicatat sebagai peristiwa. Server tetap wajib membatasi total
langkah per perangkat menurut **jam server** (lihat B10 di arsitektur.md §10).

Server menambahkan `received_at` dan menghitung `bytes_sent` dari panjang payload. Dari dua angka
itu dashboard menampilkan **penghematan bandwidth berkat edge computing**.

## 2. Status — `kelas/{sesi}/perangkat/{id}/status` (HP → server, QoS 1)

```json
{ "v": 1, "state": "online", "ts": 1764480000000 }
```

`state`: `online` | `offline` | `latar` (halaman tersembunyi, sensor berhenti).
Saat CONNECT, HP mendaftarkan **Last Will** `{ "v": 1, "state": "offline" }`. Broker mengirimkan
pesan itu sendiri bila HP hilang tanpa pamit (konsep MQTT yang penting untuk diajarkan).

| Field | Aturan |
|---|---|
| `ts` | **wajib** untuk `online` dan `latar`; **opsional** untuk `offline`. Last Will didaftarkan saat CONNECT, jadi `ts`-nya pasti basi. Untuk `offline`, server selalu memakai waktu terima. |
| `clock_offset_ms` | opsional, hanya untuk `online` (lihat §6) |

## 3. Perintah — `kelas/{sesi}/perangkat/{id}/perintah` (server → HP, QoS 1)

```json
{ "v": 1, "id": "c7f2k9", "ts": 1764480000000, "type": "getar", "pattern": [200, 100, 200] }
```

| `type` | Field tambahan | Efek aktuator di HP |
|---|---|---|
| `getar` | `pattern`: int[] ≤ 10 elemen, tiap ≤ 1000 ms | `navigator.vibrate(pattern)` (Android; iOS tidak mendukung → kilat layar) |
| `warna` | `color`: `#rrggbb`, `duration_ms` ≤ 10000 | layar penuh berwarna |
| `pesan` | `text`: ≤ 120 karakter | kartu pesan dari dosen |
| `tantangan_selesai` | `challenge_id`, `rank`: int \| null | getar pola "menang" + layar hijau + peringkat |
| `dikeluarkan` | — | token dihapus, kembali ke layar gabung |
| `nama_diganti` | `nickname`: aturan sama dengan nama panggilan saat join | nama di layar HP diganti (dosen mengganti nama tidak pantas, 3.8d) |

## 4. Siaran — `kelas/{sesi}/siaran` (server → semua, QoS 1)

```json
{
  "v": 1, "ts": 1764480000000, "type": "tantangan_mulai",
  "challenge": { "id": "h3m1x8", "kind": "lompat_n", "target": 10, "ends_at": 1764480060000 }
}
```

`type`: `tantangan_mulai` | `tantangan_selesai` | `pengumuman` (dengan `text`) | `sesi_berakhir`.
Untuk `tantangan_selesai` kolektif (`semua_diam`), ada field `success: boolean`.

## 5. Statistik — `kelas/{sesi}/statistik` (server → semua, QoS 0, retained, tiap 1 dtk)

```json
{
  "v": 1, "ts": 1764480001000,
  "online": { "hp": 38, "virtual": 500 },
  "activities": { "diam": 21, "jalan": 12, "lari": 3, "lompat": 2, "tidak_diketahui": 0 },
  "total_steps": 1840,
  "total_jumps": 57,
  "challenge": { "id": "h3m1x8", "kind": "lompat_n", "target": 10, "completed": 7, "ends_at": 1764480060000 },
  "leaderboard": [ { "nickname": "Rina", "value": 10, "rank": 1 } ]
}
```

`activities` hanya menghitung HP asli. Data perangkat virtual ditampilkan terpisah di dashboard.
`leaderboard` berisi maksimal 5 entri dan hanya HP asli.

## 6. Metrik lapisan — `kelas/{sesi}/metrik` (server → monitor, QoS 0, retained, tiap 1 dtk)

Data untuk **visualisasi aliran 4 lapisan** di proyektor.

```json
{
  "v": 1, "ts": 1764480001000,
  "l1": { "devices": 538, "samples_per_s": 27400, "bytes_raw_per_s": 1315000 },
  "l2": { "msgs_in_per_s": 269, "bytes_in_per_s": 67000, "msgs_out_per_s": 540,
          "rejected": { "acl": 0, "schema": 2, "rate": 0 }, "loss_pct": 0.4, "late": 3 },
  "l3": { "proc_ms_p50": 0.3, "db_rows_per_s": 269, "rules_fired": 1 },
  "l4": { "subscribers": 540, "latency_ms_p50": 180, "latency_ms_p95": 420 }
}
```

`latency_ms` = waktu terima di server − (ts HP + selisih jam). Selisih jam (`clock_offset`)
dihitung HP saat join dari `serverTime` dan waktu pulang-pergi, lalu dikirim bersama status
`online` (field opsional `clock_offset_ms`).

## 7. REST — body utama

**`POST /api/join`**
```json
// permintaan
{ "code": "K7P2QX", "nickname": "Rina", "platform": "android" }
// jawaban 201
{ "device_id": "a8k2m9x0q1", "token": "<64 karakter hex>", "session_id": "s4n8w2p6",
  "session_title": "IoT — Pertemuan 5", "nickname": "Rina", "server_time": 1764480000000,
  "mqtt_path": "/mqtt" }
```
- `code`: 6 karakter dari alfabet `ABCDEFGHJKMNPQRSTUVWXYZ23456789` (tanpa 0/O/1/I/L agar tidak
  tertukar), tidak peka huruf besar/kecil. Hanya ASCII: huruf non-ASCII seperti `ﬀ` tidak
  diubah menjadi kode sah.
- `nickname`: 2–20 karakter, terdiri dari huruf **Latin** (huruf beraksen seperti `é`/`ñ` boleh),
  angka 0–9, spasi, atau `-_.`. Nama dinormalisasi NFKC dulu (`Ｂｕｄｉ` → `Budi`). Nama dari aksara
  lain (Sirilik, Han, Jawa, dll.) ditolak, supaya tidak ada nama kembar yang tampak sama
  (`Вudi` vs `Budi`). Huruf dibatasi ke daftar putih ASCII + Latin-1 + Latin Extended-A
  (U+00C0–U+017F tanpa `×` `÷`); huruf Latin lain seperti `ǀ`, `ꞵ`, `ǝ`, `ʙ` ditolak karena
  tampak sama dengan huruf biasa (review 3.2). Deret 5 angka atau lebih ditolak supaya NIM
  tidak dipakai sebagai nama. Nama juga disaring dari daftar kata tidak pantas dan harus unik
  dalam satu sesi menurut **kerangka**-nya (lihat arsitektur.md B4; jika bentrok, server
  menambahkan angka, mis. `Rina2`). *(Diperketat setelah review keamanan tugas 2.3 dan 3.2.)*
- `platform`: `android` | `ios` | `lainnya`.
- Jawaban `nickname` = nama yang benar-benar dipakai. Bisa berbeda dari isian bila nama itu
  sudah dipakai (`Rina` → `Rina2` … `Rina99`; nama dasar dipotong agar tetap ≤ 20 karakter).
  HP menampilkan nama ini. *(Ditambahkan di tugas 3.4, keputusan lead 02-12-2026.)*
- Semua jawaban `/api/join` memakai `Cache-Control: no-store`.
- Galat (keputusan lead 02-12-2026, tugas 3.4), selalu berbentuk `{ "error": "<kode>" }`:

  | Kode | `error` | Arti |
  |---|---|---|
  | 400 | `permintaan_tidak_valid` | isian salah; `fields` berisi nama field saja |
  | 400 | `nama_tidak_pantas` | nama memuat kata tidak pantas (`fields: ["nickname"]`) |
  | 403 | `join_dikunci` | join sedang ditutup dosen; HP menampilkan "Join sedang ditutup dosen" |
  | 403 | `sesi_penuh` | sudah 100 HP aktif, atau 300 baris HP (termasuk yang dikeluarkan) |
  | 404 | `kode_tidak_ditemukan` | kode tidak ada atau sesinya sudah selesai |
  | 409 | `nama_dipakai` | nama dan semua akhiran 2–99 sudah dipakai |
  | 429 | `terlalu_sering` | kena batas laju; ada header `Retry-After` (detik) |

- Galat umum untuk **semua** rute REST (tugas 3.10, temuan T3): body yang tidak bisa dibaca
  (JSON rusak atau kosong) → `400 permintaan_tidak_valid`; body > 4 KB → `413 payload_terlalu_besar`;
  `Content-Type` selain JSON → `415 tipe_tidak_didukung`; galat server → `500 kesalahan_server`.
  Kode bawaan Fastify (`FST_ERR_*`) tidak pernah dikirim ke klien.

**`POST /api/dosen/login`** → `{ "password": "…" }`. Berhasil: `204` + cookie `dosen`
(`HttpOnly; Secure; SameSite=Strict; Path=/api/dosen`, 8 jam). Salah: `401`. Terlalu sering:
`429` + `Retry-After` (5×/menit per IP dan 20 gagal per 10 menit untuk semua IP; login dari
laptop dosen sendiri lewat `localhost` bebas batas). Semua `POST/PATCH/DELETE` ke
`/api/dosen/*` wajib membawa header `Origin` dari URL tunnel atau `localhost` (`403` bila tidak).

**`POST /api/dosen/logout`** → tanpa body. Selalu `204` dan menghapus cookie, juga bila cookie
sudah tidak berlaku. Header `Origin` tetap wajib.

**`POST /api/dosen/sesi`** → `{ "title": "IoT — Pertemuan 5" }`. Jawaban (juga untuk
`GET /api/dosen/sesi`, `…/akhiri`, `…/kunci-join`, `…/ganti-kode`):
```json
{ "id": "k3x9q2m7a0bz", "code": "K7P2QX", "title": "IoT — Pertemuan 5", "status": "aktif",
  "created_at": 1764480000000, "ended_at": null, "join_locked": false }
```
Hanya satu sesi aktif sekaligus (`409 sesi_aktif_masih_ada`; dijamin juga oleh database,
migrasi 004). `…/kunci-join` menerima
`{ "locked": true }`. Galat memakai bentuk `{ "error": "<kode>" }`; galat validasi menambah
`fields` berisi nama field saja, tanpa nilai masukan.

**`POST /api/dosen/monitor-token`** → tanpa body; untuk sesi yang sedang aktif. Jawaban `201`:
```json
{ "monitor_id": "m4k8q2x7a1bz", "token": "<64 karakter hex>", "session_id": "k3x9q2m7a0bz",
  "mqtt_path": "/mqtt", "expires_at": 1764508800000 }
```
Proyektor CONNECT dengan `username` = `clientId` = `monitor_id`, `password` = `token`, lalu hanya
boleh SUBSCRIBE `kelas/{session_id}/#`. Token disimpan di memori server (hangus saat server
di-restart atau sesi berakhir), berlaku 8 jam, maks 5 per sesi. Galat: `409 tidak_ada_sesi_aktif`,
`409 batas_token_monitor`. *(Tugas 3.5.)*

**`POST /api/dosen/perangkat/{id}/keluarkan`** → tanpa body. `204`: token dicabut, HP menerima
perintah `dikeluarkan`, lalu koneksinya diputus. Galat: `400 id_tidak_valid`,
`404 perangkat_tidak_ditemukan` (sejak 3.9 juga perangkat virtual), `409 sesi_sudah_selesai`
(sejak 3.9), `409 sudah_dikeluarkan`. *(Tugas 3.5; disamakan dengan keluarkan massal di 3.9, P4.)*

**`POST /api/dosen/sesi/{id}/virtual`**
```json
{ "count": 50 }
```
`count` 1–1000. `201 {"created": 50, "total": 50}`: `total` = perangkat virtual aktif di sesi itu.
Nama otomatis `sim-0001`, `sim-0002`, … Perangkat virtual tidak punya token dan tidak bisa login
MQTT; datanya dibangkitkan di dalam server. Galat: `400 id_tidak_valid`, `400 permintaan_tidak_valid`,
`404 sesi_tidak_ditemukan`, `409 sesi_sudah_selesai`, `409 batas_virtual` (lebih dari 1000 aktif
atau 3000 baris virtual per sesi; tidak ada yang dibuat sebagian), `429 terlalu_sering` +
`Retry-After` (POST dan DELETE berbagi batas 1×/detik per sesi). *(Tugas 3.9a.)*

Nama `sim-…` dicadangkan untuk perangkat virtual: join atau ganti nama HP dengan nama yang
tampak seperti itu (mis. `sim-0007`, `Sim 7`, `sim-OOOl`; huruf O/l/I dihitung sebagai angka) dijawab
`400 nama_tidak_pantas` (review 3.9a, R1).

**`DELETE /api/dosen/sesi/{id}/virtual`** → tanpa body. `200 {"removed": 50}`: semua perangkat
virtual aktif di sesi itu dihapus (dicabut). Galat: `400 id_tidak_valid`, `404 sesi_tidak_ditemukan`,
`409 sesi_sudah_selesai`, `429 terlalu_sering`. *(Tugas 3.9a.)*

**`GET /api/dosen/sesi/{id}/riwayat?bucket_s=60`** → data agregat untuk grafik panel dosen.
`bucket_s` hanya `10`, `30`, `60` (bawaan), atau `300`.
```json
{
  "session_id": "k3x9m2p7q1ab", "status": "aktif", "bucket_s": 60,
  "start": 1765000000000, "end": 1765000150000,
  "buckets": [
    { "t_s": 0,
      "activities": { "diam": 12, "jalan": 30, "lari": 4, "lompat": 1, "tidak_diketahui": 0 },
      "devices": 23, "steps": 410, "jumps": 3, "msgs": 47,
      "bytes_raw": 512000, "bytes_sent": 9800, "latency_ms_avg": 85 }
  ],
  "challenges": [
    { "id": "t8m2k4x9", "kind": "lompat_n", "target": 10, "start_s": 600, "end_s": 660,
      "status": "selesai", "success": null }
  ]
}
```
Rentang = sejak sesi dibuat sampai selesai (atau sampai sekarang bila masih aktif), menurut jam
server (`diterima_pada`). Semua kotak dikirim, kotak kosong berisi 0 dan `latency_ms_avg: null`.
`activities` = jumlah **jendela** per aktivitas; `devices` = jumlah HP berbeda di kotak itu; `t_s`,
`start_s`, `end_s` = detik sejak awal sesi. Hanya HP asli yang belum dikeluarkan; tanpa nama atau
ID perangkat. `challenges` memuat semua tantangan sesi, termasuk yang batal. Galat:
`400 id_tidak_valid`, `400 bucket_tidak_valid`, `400 permintaan_tidak_valid` (parameter lain),
`400 terlalu_banyak_kotak` (lebih dari 1000 kotak; pilih `bucket_s` lebih besar),
`404 sesi_tidak_ditemukan`. *(Tugas 3.9c.)*

**`GET /api/dosen/sesi/{id}/perangkat`** → `200`
```json
{
  "session_id": "k3x9m2p7q1",
  "status": "aktif",
  "counts": { "hp": 38, "hp_online": 35, "hp_removed": 2, "virtual": 500, "virtual_online": 500 },
  "devices": [
    { "device_id": "a8k2m9x0q1", "nickname": "Rina", "kind": "hp", "platform": "android",
      "status": "online", "joined_at": 1764480000000, "last_seen": 1764480095000,
      "removed_at": null, "activity": "jalan", "steps": 412, "jumps": 3,
      "loss_pct": 1.25, "latency_ms": 85 }
  ]
}
```
HP dan perangkat virtual aktif dalam satu daftar (`kind`), urut waktu bergabung, tanpa paging. HP
yang dikeluarkan tetap tampil dengan `removed_at`; virtual yang dihapus tidak. `counts.hp` = HP yang
belum dikeluarkan; "online" = status `online` atau `latar`. `activity`, `steps`, `jumps`,
`loss_pct` (persen celah seq, dua desimal) dan `latency_ms` (median latensi terakhir) berasal dari
memori server, jadi `null` bila belum ada telemetri sejak server menyala, bila HP dikeluarkan, dan
bila sesi sudah selesai (semua perangkat lalu tampil `offline`). Setelah restart, `steps`/`jumps`
sesi aktif dipulihkan dari DB. **Tidak pernah** memuat `token_hash`, kerangka nama, atau baterai.
Galat: `400 id_tidak_valid`, `404 sesi_tidak_ditemukan`. *(Tugas 3.9e.)*

**`PATCH /api/dosen/perangkat/{id}`**
```json
{ "nickname": "Bintang" }
```
`200 {"device_id": "a8k2m9x0q1", "nickname": "Bintang"}`, lalu HP itu menerima perintah
`nama_diganti`. Aturan nama sama dengan join, tetapi **tanpa akhiran otomatis**. Nama yang tampak
sama dengan nama HP itu sendiri (mis. "Rina" → "rina") boleh. Galat: `400 id_tidak_valid`,
`400 permintaan_tidak_valid`, `400 nama_tidak_pantas`, `404 perangkat_tidak_ditemukan` (juga
perangkat virtual), `409 sesi_sudah_selesai`, `409 sudah_dikeluarkan`, `409 nama_dipakai`. Tidak
dicatat sebagai peristiwa (K13). *(Tugas 3.8d, K12.)*

**`POST /api/dosen/sesi/{id}/keluarkan-massal`**
```json
{ "device_ids": ["a8k2m9x0q1", "b7j3n8w2p4"] }
```
1–100 ID; ID ganda dihitung sekali. `200 {"removed": 1, "skipped": 1}`: `removed` = baru dicabut,
`skipped` = sudah dikeluarkan sebelumnya. Semua ID wajib HP asli milik sesi `{id}`; satu ID yang
tidak dikenal → `404 perangkat_tidak_ditemukan` dan tidak ada yang berubah. Galat lain:
`400 id_tidak_valid` (ID sesi di path), `400 permintaan_tidak_valid`, `404 sesi_tidak_ditemukan`,
`409 sesi_sudah_selesai`. *(Tugas 3.8d, K11.)*

**`POST /api/dosen/sesi/{id}/tantangan`**
```json
{ "action": "mulai", "kind": "lompat_n", "target": 10, "duration_s": 60 }
{ "action": "batal" }
```
Batas: `target` 1–200, `duration_s` 10–600. Untuk `semua_diam`, `target` adalah lama diam dalam
detik dan tidak boleh melebihi `duration_s`, karena tantangan seperti itu mustahil diselesaikan.

Teks yang tampil ke kelas (`text` pesan/pengumuman, `session_title`) tidak boleh berisi karakter
tersembunyi: baris baru, tab, zero-width (U+200B), atau pembalik arah (U+202E).

**`POST /api/dosen/sesi/{id}/perintah`**
```json
{ "to": "semua", "type": "warna", "color": "#ff8800", "duration_ms": 3000 }
{ "to": "a8k2m9x0q1", "type": "pesan", "text": "Coba lompat lebih tinggi!" }
```
`to`: `"semua"` atau satu ID perangkat. `type` hanya `getar` | `warna` | `pesan`.
`dikeluarkan` memakai endpoint sendiri, dan `tantangan_selesai` hanya dibuat oleh server.

## 8. Ringkasan ukuran (alasan edge computing)

| | Data mentah (jika dikirim) | Ringkasan edge |
|---|---|---|
| Per jendela 2 dtk | 104 sampel × ±48 B ≈ **5 KB** | **±260 B** |
| Per HP per jam | ≈ 9 MB | ≈ 0,47 MB |
| 60 HP, 1 kuliah (100 menit) | ≈ 900 MB | ≈ 47 MB |

Penghematan ±95% ini adalah argumen utama mengapa edge computing ada.
