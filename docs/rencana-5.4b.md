# Rencana 5.4b: server di PC Linux lewat Tailscale

**Status: DISETUJUI lead pada 26-12-2026**: port 443 dipinjam dari MetaJurusan selama kelas.

Alamat PC ditulis sebagai `<pc>.ts.net`; nama aslinya tidak disimpan di repo.

## Alur

```mermaid
flowchart LR
  U["HP uji (ada Tailscale)"] -->|"https :8447<br/>Serve, khusus tailnet"| S
  M["HP mahasiswa"] -->|"https :443<br/>Funnel, hanya saat kelas"| S
  D["Laptop dosen"] -->|"ssh -L 3300"| S
  subgraph PC["PC Linux"]
    S["server kelas<br/>127.0.0.1:3300"]
  end
```

Laptop dengan `cloudflared` tetap bisa dipakai sebagai cadangan.

## Perubahan server

`PROXY_MODE` di `.env`: `cloudflare` (bawaan) atau `tailscale`.

| Hal | Aturan |
|---|---|
| IP asli HP | `cloudflare`: `CF-Connecting-IP`; `tailscale`: `X-Forwarded-For`. Hanya dari soket loopback |
| Header mode lain | diabaikan (Tailscale meneruskan `CF-Connecting-IP` kiriman klien apa adanya) |
| Dosen "lokal" (bebas batas login) | soket loopback tanpa penanda proxy apa pun, di kedua mode |

Dasar: `ipn/ipnlocal/serve.go` Tailscale v1.106.6 menimpa `X-Forwarded-For` dengan alamat asal dan
menandai permintaan Funnel dengan `Tailscale-Funnel-Request`.

## Pemasangan di PC

1. Node 24 di `~/node24` (arsip resmi nodejs.org, dicocokkan dengan `SHASUMS256.txt`).
2. Kode di `~/iot-simulator`, lalu `npm ci` dan `npm run build`.
3. `.env` diisi **oleh lead** di PC: `TEACHER_PASSWORD`, `HOST=127.0.0.1`, `PORT=3300`,
   `PROXY_MODE=tailscale`, `PUBLIC_URL=https://<pc>.ts.net:8447`.
4. Layanan: salin `scripts/linux/iot-kelas.service` ke `~/.config/systemd/user/`, lalu
   `systemctl --user enable --now iot-kelas`. Perlu `Linger=yes`
   (`loginctl show-user $USER -p Linger`; di PC ini sudah). Bila gagal menyala:
   `journalctl --user -u iot-kelas`.
5. Uji: `sudo tailscale serve --bg --https=8447 http://127.0.0.1:3300`. Sesudah selesai:
   `sudo tailscale serve --https=8447 off`.

## Saat kelas (port 443)

Jangan pernah memakai `tailscale serve reset`: semua pemetaan lain ikut terhapus. Jangan pula
meneruskan TCP mentah (`--tcp`, `--tls-terminated-tcp`) ke port 3300: permintaannya tidak
berpenanda, jadi dianggap dosen lokal tanpa batas login.

Semula 443 memang Funnel (publik) ke MetaJurusan. Catat `tailscale funnel status` sebelum
meminjam, dan cocokkan lagi sesudah mengembalikan. Pemetaan `--bg` bertahan sesudah PC dinyalakan
ulang.

```
sudo tailscale funnel --bg --https=443 http://127.0.0.1:3300    # pinjam (MetaJurusan tidak bisa diakses)
sudo tailscale funnel --bg --https=443 http://127.0.0.1:3000    # kembalikan sesudah kelas
```

Ubah `PUBLIC_URL` menjadi `https://<pc>.ts.net` (tanpa port) sebelum kelas, lalu
`systemctl --user restart iot-kelas`.

**Panel dosen selalu lewat SSH**: `ssh -L 3300:127.0.0.1:3300 <pengguna>@<pc>`, lalu
`http://localhost:3300`. Lewat alamat publik, satu orang bisa menghabiskan jatah gagal global dan
mengunci dosen.

## Wajib dicek sebelum kelas

- Lewat **Funnel**, dari luar tailnet: 6 login salah sambil mengganti-ganti `X-Forwarded-For` dan
  `CF-Connecting-IP` kiriman sendiri harus berakhir `429`; dari jaringan lain masih `401`.
  (Sejauh ini baru dibuktikan dari kode sumber Tailscale.)
- Panel dosen lewat SSH dicoba.
- Uji beban lewat Funnel: batas bandwidthnya tidak diumumkan.
- Port 443 sudah dikembalikan sesudah uji.

## Batasan yang diketahui

- Cookie tidak dipisah per port: bila dosen login lewat alamat publik, cookie-nya ikut terkirim ke
  layanan lain di `<pc>.ts.net` pada path `/api/dosen`. Lewat SSH (`localhost`) tidak.
- Selama 443 dipinjam, MetaJurusan tidak bisa diakses publik, dan alamatnya menampilkan server kelas.
- `PROXY_MODE` yang salah: `tailscale` di balik cloudflared membuat seluruh kelas berbagi satu
  jatah; `cloudflare` di balik Serve (tailnet) masih mempercayai `CF-Connecting-IP` kiriman klien.
- Lewat Serve, perangkat ber-IPv6 Tailscale berbagi satu jatah (kunci /64). Funnel tidak terkena.

## Selesai bila

HP Android 14 bisa gabung dan mengirim data sensor lewat `:8447`, server membaca alamat Tailscale
HP itu, dan login lewat proxy tidak dianggap lokal.

## Hasil uji (26-12-2026)

| Uji | Hasil |
|---|---|
| CI lokal (instal, tipe, 3000 tes, build, pindai rahasia) | hijau |
| Serve `:8447` dari laptop: `/hp`, sertifikat | 200, sah |
| 6 login salah dengan `X-Forwarded-For` dan `CF-Connecting-IP` palsu berganti-ganti | percobaan ke-6 `429`: header ditimpa Tailscale, tidak dianggap lokal |
| HP Android 14 (Chrome): gabung, sensor, pindah aplikasi lalu kembali | 83 jendela diterima, tanpa penolakan |
| Funnel `:443` | belum diuji (lihat "Wajib dicek sebelum kelas") |

Alamat Tailscale HP tidak diperiksa langsung (server tidak mencatat IP). Pengenalan gerak di HP asli
belum akurat (jalan dengan tangan mengayun, hitungan lompatan); itu pekerjaan kalibrasi, bukan
tahap ini.
