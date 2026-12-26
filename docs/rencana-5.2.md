# Rencana tahap 5.2: layar gabung

**Status: DISETUJUI lead pada 26-12-2026**, termasuk saran untuk keputusan 1–3. Sudah dikerjakan
(lihat "Catatan pelaksanaan").

Acuan: [rencana-fase5.md](rencana-fase5.md), [wireframe.md](wireframe.md) A1,
[skema-pesan.md](skema-pesan.md) §7.

## Tujuan

Mahasiswa membuka `/hp#k=KODE`, mengisi nama panggilan, lalu bergabung. Token disimpan di
`sessionStorage`. Setiap galat tampil sebagai kalimat Indonesia berisi tindakan yang bisa diambil.

## Alur

```mermaid
flowchart TD
  A["Buka /hp#k=KODE"] --> B{"Ada simpanan, dan kodenya sama<br/>(atau alamat tanpa kode)?"}
  B -->|ya| S["Layar sementara:<br/>Bergabung sebagai NAMA"]
  B -->|tidak| F["Layar gabung<br/>judul sesi dari GET /api/info"]
  F --> V{"isian lolos<br/>skema zod?"}
  V -->|tidak| F
  V -->|ya| J["POST /api/join (tombol dikunci,<br/>batas waktu 10 dtk)"]
  J -->|201| K["hitung selisih jam,<br/>simpan"] --> S
  J -->|"galat / jaringan"| P["pesan galat"] --> F
```

## Berkas (di `apps/web/src/`)

| Berkas | Isi | Dites |
|---|---|---|
| `gabung/kode-alamat.ts` | ambil kode dari `#k=` | ya |
| `gabung/platform.ts` | `android` / `ios` / `lainnya` dari user agent | ya |
| `gabung/kirim-gabung.ts` | periksa isian, kirim, periksa jawaban, hitung selisih jam | ya |
| `gabung/pesan-galat.ts` | kode galat → kalimat | ya |
| `sesi/simpanan.ts` | simpan, baca (diperiksa zod), hapus | ya |
| `LayarGabung.vue`, `AplikasiHp.vue` | tampilan saja | diperiksa di browser |

Selain itu: proxy `/api` dan `/mqtt` di server pengembangan Vite (hanya `localhost`).

## Pesan galat

| Jawaban server | Kalimat di layar |
|---|---|
| 400 `permintaan_tidak_valid` | "Periksa isian kode dan nama." (bidang yang salah ditandai) |
| 400 `nama_tidak_pantas` | "Nama ini tidak bisa dipakai, pilih nama lain." |
| 403 `join_dikunci` | "Join sedang ditutup dosen." |
| 403 `sesi_penuh` | "Sesi sudah penuh. Beri tahu dosen." |
| 404 `kode_tidak_ditemukan` | "Kode tidak ditemukan atau sesinya sudah selesai." |
| 409 `nama_dipakai` | "Nama sudah dipakai. Pilih nama lain." |
| 429 `terlalu_sering` | "Terlalu banyak percobaan. Coba lagi dalam N detik." (dari `Retry-After`; tombol dikunci, tanpa ulang otomatis) |
| 500 `kesalahan_server` | "Server bermasalah. Coba lagi." |
| jaringan putus, batas waktu, atau jawaban bukan JSON | "Server tidak bisa dihubungi. Periksa internet, lalu coba lagi." |
| kode lain | "Gagal bergabung. Coba lagi." |

## Langkah (tes dulu, satu PR)

1. Fungsi murni: kode dari alamat, platform, pesan galat.
2. `kirim-gabung`: tiap kode galat, `Retry-After`, batas waktu, jawaban rusak, selisih jam.
3. `simpanan`: isi rusak diabaikan; `sessionStorage` yang menolak tidak membuat aplikasi macet.
4. Tes kontrak di `apps/server`: `kirim-gabung` terhadap rute join asli, supaya bentuk pesan cocok.
5. Komponen tampilan, gaya minimal dan mode gelap (gaya akhir diajukan sebelum 5.5).
6. Uji di browser dengan server asli dan CSP aktif, dengan tangkapan layar.
7. `ci-local.ps1`, review keamanan (token, data pengguna), PR.

**Selesai bila:** tiap kode galat punya tes; token hanya ada di `sessionStorage` (tidak di alamat,
log, atau `localStorage`); muat ulang tidak membuat perangkat baru; `/hp` tetap < 200 KB gzip.

## Keputusan yang diminta

1. **Kode di alamat berbeda dari simpanan** (mis. kelas baru di tab yang sama): tampilkan layar
   gabung lagi. *Saran: setuju.*
2. **Nama ditolak** memakai kalimat netral di atas. *Saran: setuju.*
3. **Sesudah bergabung** hanya layar sementara; izin sensor dikerjakan di 5.4. *Saran: setuju.*

## Di luar cakupan

MQTT (5.3), sensor (5.4), gaya akhir (5.5), tombol keluar. Token yang sudah tidak berlaku baru
ketahuan saat menyambung MQTT, jadi penghapusannya ada di 5.3.

## Catatan pelaksanaan

Tambahan kecil di luar teks rencana:

- Kode rusak di alamat (mis. `#k=12`) dianggap bukan "alamat tanpa kode", jadi layar gabung tampil.
- Sesudah bergabung, `#k=` disamakan dengan kode yang dipakai, supaya muat ulang tidak membuat
  perangkat baru bila kode diketik sendiri.
- Alamat yang berganti saat permintaan berjalan tidak membatalkan permintaan; hasilnya disimpan.
  Kecuali bila alamat baru itu memulihkan sesi tersimpan: formulir ditutup dan hasil yang datang
  belakangan dibuang, supaya sesi yang sedang dipakai tidak tertimpa.
- iPad yang mengaku "Macintosh" dikenali lewat layar sentuh.

Keterbatasan yang diketahui, diterima lead pada 26-12-2026:

- Jawaban gabung yang hilang atau lewat 10 detik membuat percobaan berikutnya menjadi `Rina2`,
  dengan satu perangkat tak terpakai. Diterima; protokol join tidak diubah.
- Sesudah dosen mengganti kode, peserta lama yang memindai QR baru di tab yang sama bergabung
  sebagai perangkat baru (akibat keputusan 1). Saat kelas: **minta peserta yang sudah bergabung
  tidak memindai ulang.**
