# Rencana tahap 5.3: klien MQTT

**Status: DISETUJUI lead pada 26-12-2026**, termasuk ketiga saran. Sudah dikerjakan.

Acuan: [rencana-fase5.md](rencana-fase5.md) "Aturan klien MQTT", [skema-pesan.md](skema-pesan.md)
§1–§5.

## Tujuan

Sesudah bergabung, HP tersambung ke broker kelas, menyambung lagi sendiri bila putus, menyimpan
sementara hasil sensor saat terputus, dan menerima pesan dari server. Sensornya sendiri baru di 5.4.

## Alur

```mermaid
stateDiagram-v2
  [*] --> Menyambung: sesi tampil
  Menyambung --> TabLain: tab lain memegang kunci
  Menyambung --> Terhubung: CONNACK 0
  Menyambung --> Menunggu: jaringan gagal
  Menunggu --> Menyambung: jeda habis
  Terhubung --> Menunggu: koneksi putus
  Terhubung --> Selesai: dikeluarkan / sesi_berakhir
  Menyambung --> Selesai: CONNACK 5
  Menyambung --> Rusak: CONNACK 2 atau 6
```

Setiap kali tersambung: subscribe (`perintah`, `siaran`, `statistik`), kirim status, lalu kirim
antrean dari yang tertua.

## Berkas (di `apps/web/src/`)

| Berkas | Isi | Dites |
|---|---|---|
| `klien/jeda.ts` | jeda sambung ulang | ya |
| `klien/antrean.ts` | antrean jendela, maksimal 30 | ya |
| `klien/pesan-masuk.ts` | periksa topik dan isi dengan zod; abaikan pesan kosong | ya |
| `klien/klien-mqtt.ts` | sambung, status, kirim, berhenti permanen | ya, broker asli |
| `klien/satu-tab.ts` | kunci satu tab (Web Locks) | ya |
| `klien/connack.ts` | arti kode CONNACK | ya |
| `klien/alamat.ts` | alamat WebSocket dari alamat halaman | ya |
| `klien/kalimat.ts` | kalimat tiap keadaan | ya |
| `LayarSesi.vue` | menjalankan klien untuk sesi yang tampil | di browser |
| `AplikasiHp.vue` | baris status, keluar dari sesi | di browser |

Tes broker asli ada di `apps/server` (seperti `kontrak-gabung.test.ts`), jadi modul klien tidak
boleh memakai DOM; alamat, jam, angka acak, dan pewaktu disuntikkan.

## Aturan teknis

- Klien mqtt.js baru untuk tiap percobaan: `reconnectPeriod: 0`, `queueQoSZero: false`,
  `resubscribe: false`, `timerVariant: "native"`, keepalive 30 detik, Last Will `offline`.
- Jeda sambung ulang: batas atas 1, 2, 4, 8, 16, lalu 30 detik, dipilih acak dari 0 sampai batas
  itu (sekelas bisa menyambung bersamaan). Kembali ke 1 detik hanya sesudah tersambung 30 detik.
- Antrean hanya di memori. Penuh → yang tertua dibuang. Dikirim satu jendela tiap 50 ms (bukan
  sekaligus seperti draf awal): di peramban, mqtt.js menggabungkan publish serentak menjadi satu
  pesan WebSocket yang melewati batas 4 KB server, dan seluruh antrean hilang.
- Klien mengikuti sesi yang tampil. Saat `#k=` berganti, klien lama dihentikan. Pesan terlambat
  dari klien lama tidak boleh menghapus simpanan perangkat lain (dicocokkan `device_id`).
- 5.3 belum punya sensor, jadi HP selalu mengirim `latar`. **Sampai 5.4 selesai, semua HP tampil
  "latar" di panel dosen.** Modul menyediakan cara mengganti keadaan menjadi `online`.

## Kalimat di layar

| Keadaan | Kalimat | Simpanan |
|---|---|---|
| menyambung | "Menyambung…" | tetap |
| terhubung | "Terhubung" | tetap |
| terputus | "Koneksi terputus. Menyambung lagi…" | tetap |
| `dikeluarkan` | "Kamu dikeluarkan dari sesi oleh dosen." | dihapus, ke layar gabung |
| `sesi_berakhir` | "Sesi sudah berakhir." | dihapus, ke layar gabung |
| CONNACK 5 | "Sesi ini tidak berlaku lagi: sudah selesai, atau kamu dikeluarkan." | dihapus, ke layar gabung |
| CONNACK 2 atau 6 | "Aplikasi bermasalah. Muat ulang; bila tetap gagal, beri tahu dosen." | tetap |
| tab lain | "Sudah dibuka di tab lain. Tutup tab itu, lalu muat ulang." | tetap |

## Langkah (tes dulu, satu PR)

1. Fungsi murni: jeda, antrean, keputusan CONNACK, pemeriksaan pesan masuk.
2. `klien-mqtt` terhadap broker asli: tersambung, status, sambung ulang, antrean berurutan,
   `dikeluarkan`, `sesi_berakhir`, token dicabut saat terputus, `nama_diganti`. Tes juga menjaga
   bentuk CONNECT, karena server menjawab 5 bila bentuknya salah, dan itu akan menghapus simpanan.
3. Kunci satu tab.
4. Sambungkan ke layar sementara.
5. Uji di browser dengan CSP aktif: server dimatikan lalu dinyalakan, HP dikeluarkan, sesi
   diakhiri, muat ulang, tab digandakan.
6. `ci-local.ps1`, review keamanan (token), agen tester, PR.

**Selesai bila:** tiap baris tabel kalimat punya tes atau bukti browser; token hanya di
`sessionStorage` dan paket CONNECT (tidak di alamat atau log); tidak ada pelanggaran CSP; `/hp`
< 200 KB gzip.

## Batasan yang diketahui

- Telemetri QoS 0: jendela yang dikirim sebelum putusnya koneksi terdeteksi bisa hilang.
- Jendela antrean membawa `ts` lama, jadi angka latensi naik sesaat sesudah sambung ulang.
- Nama yang diganti dosen saat HP terputus tidak sampai ke HP (perintah tidak disimpan server);
  proyektor dan database tetap benar.
- HP yang jamnya meleset lebih dari 1 hari tampil "Terhubung", tetapi datanya ditolak server.
- Bila `localStorage.debug` dinyalakan dari konsol, pustaka `mqtt-packet` mencetak token di konsol
  HP itu sendiri (terbukti di browser). Risikonya rendah: pemilik konsol juga bisa membaca
  `sessionStorage`. Jangan menyalakannya saat membagikan layar.

## Keputusan yang diminta

1. **Tampilan di 5.3.** *Saran: sambungkan minimal ke layar sementara* (baris status dan keluar
   dari sesi), supaya bisa diuji di browser dengan CSP. Pilihan lain: modul saja.
2. **Tab digandakan.** `sessionStorage` ikut tersalin, sehingga dua tab ber-ID sama saling
   memutus terus. *Saran: satu tab aktif lewat Web Locks*; bila API itu tidak ada, jalan tanpa
   kunci (tersedia di HTTPS dan `localhost`).
3. **`nama_diganti`** (di tabel tahapan milik 5.6). *Saran: 5.3 memperbarui simpanan dan nama di
   layar*; pemberitahuannya tetap di 5.6.

## Di luar cakupan

Sensor, izin, Wake Lock (5.4); tab Sensor dan Aplikasi (5.5); getar, warna, pesan, tantangan
(5.6). Server tidak diubah.
