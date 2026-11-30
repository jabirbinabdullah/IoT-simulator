# Wireframe UI

> Status: **DRAF Fase 1 — menunggu persetujuan lead project**
> Wireframe ini hanya menunjukkan susunan dan isi, belum gaya visual. Gaya akan diusulkan
> terpisah di Fase 5–6.

## A. HP mahasiswa (`/hp`)

### A1. Gabung → A2. Izin sensor

```
┌──────────────────────────┐   ┌──────────────────────────┐
│  📡 Kelas IoT             │   │  Izinkan sensor gerak    │
│  IoT — Pertemuan 5        │   │                          │
│                           │   │  HP-mu akan menjadi      │
│  Kode sesi                │   │  SENSOR + EDGE COMPUTER. │
│  ┌──────────────────────┐ │   │                          │
│  │ K 7 P 2 Q X          │ │   │  ✓ Dikirim: aktivitas,   │
│  └──────────────────────┘ │   │    jumlah langkah, level │
│  (terisi otomatis dari QR)│   │    baterai — tiap 2 dtk  │
│                           │   │  ✗ Tidak dikirim: data   │
│  Nama panggilan           │   │    sensor mentah, lokasi,│
│  ┌──────────────────────┐ │   │    suara, kamera, nama   │
│  │ Rina                 │ │   │    asli                  │
│  └──────────────────────┘ │   │                          │
│  Jangan pakai nama asli   │   │  Biarkan layar menyala   │
│  atau NIM.                │   │  selama sesi.            │
│                           │   │                          │
│  [      GABUNG      ]     │   │  [ IZINKAN & MULAI ]     │
└──────────────────────────┘   │  Hanya lihat (tanpa      │
                               │  sensor) →               │
                               └──────────────────────────┘
```

### A3. Tab Sensor (L1 + edge) · A4. Tab Aplikasi (L4)

```
┌──────────────────────────┐   ┌──────────────────────────┐
│ Rina · ● terhubung  🔋71% │   │ Rina · ● terhubung  🔋71% │
├──────────────────────────┤   ├──────────────────────────┤
│        🚶                 │   │ ┌ TANTANGAN ─────── 0:42 ┐│
│      JALAN   82%          │   │ │ 10 lompatan!           ││
│                           │   │ │ ███████░░░  7 / 10     ││
│ |a| m/s²  (2 dtk terakhir)│   │ └────────────────────────┘│
│ ╭╮  ╭╮  ╭╮  ╭╮  ╭╮        │   │ Kamu hari ini             │
│ ╯╰──╯╰──╯╰──╯╰──╯╰──      │   │  Langkah 412 · Lompat 23  │
│                           │   │  ▓▓▓▓▓░░ diam  ▓▓ jalan   │
│ Langkah 412  Lompatan 23  │   │                           │
│                           │   │ Kelas (38 HP + 500 virt.) │
│ ┌ EDGE COMPUTING ───────┐ │   │  diam   ████████ 21       │
│ │ Mentah 5,0 KB → kirim │ │   │  jalan  █████ 12          │
│ │ 0,26 KB  · hemat 95%  │ │   │  lari   █ 3               │
│ │ 104 sampel @ 52 Hz    │ │   │  lompat █ 2               │
│ └───────────────────────┘ │   │                           │
│ ┌ JARINGAN ─────────────┐ │   │ 🏆 1 Rina 10 · 2 Budi 10   │
│ │ MQTT seq #128 · QoS 0 │ │   │    3 Sari 9               │
│ │ latensi 180 ms        │ │   │                           │
│ └───────────────────────┘ │   │                           │
├──────────────────────────┤   ├──────────────────────────┤
│ [ SENSOR ]   Aplikasi     │   │   Sensor    [ APLIKASI ] │
└──────────────────────────┘   └──────────────────────────┘
```

### A5. Aktuator (overlay layar penuh)

```
┌──────────────────────────┐
│██████████████████████████│  Saat perintah "warna" / tantangan:
│██████  TANTANGAN!  ██████│  layar penuh berwarna + getar.
│██████ 10 lompatan  ██████│  Otomatis hilang setelah duration_ms
│██████████████████████████│  atau ketuk untuk menutup.
└──────────────────────────┘
```

## B. Dashboard proyektor (`/proyektor`, layar 16:9)

```
┌───────────────────────────────────────────────────────────────────────────────────┐
│ IoT — Pertemuan 5        Kode K7P2QX   ▣▣ QR    ● 38 HP   ◌ 500 virtual   10:42:07 │
├──────────────────────────────────────────┬────────────────────────────────────────┤
│  ALIRAN 4 LAPISAN (live)                 │  AKTIVITAS KELAS (HP asli)             │
│                                          │  diam   ████████████ 21               │
│  L4 APLIKASI   540 pelanggan             │  jalan  ███████ 12                    │
│      ▲ ● ● ●   latensi p50 180 ms        │  lari   ██ 3                          │
│  L3 PROSES     0,3 ms/pesan · 269 baris/s │  lompat █ 2                           │
│      ▲ ●  ●    aturan aktif: 1           │                                        │
│  L2 JARINGAN   269 pesan/s · 67 KB/s     │  2 menit terakhir (area bertumpuk)     │
│      ▲ ● ● ●   hilang 0,4% · ditolak 2   │  ▁▂▃▅▆▇▆▅▃▂▁▂▃▅▆                      │
│  L1 SENSOR+EDGE 538 perangkat            │                                        │
│      27.400 sampel/s → 1,3 MB/s mentah   │  🏆 TANTANGAN: 10 lompatan   0:42      │
│      ⇒ dikirim 67 KB/s (hemat 95%)       │  1 Rina  2 Budi  3 Sari  … 7/38 selesai│
│  (titik = paket bergerak; merah = ditolak)│                                        │
├──────────────────────────────────────────┴────────────────────────────────────────┤
│ LOG: 10:42:05 Budi bergabung · 10:42:06 ditolak skema (a8k2…) · 10:42:07 Sari ✓     │
└───────────────────────────────────────────────────────────────────────────────────┘
```

## C. Panel dosen (`/dosen`, laptop)

```
┌───────────────────────────────────────────────────────────────────────────────────┐
│ Panel Dosen                                          [Buka proyektor ↗] [Keluar]   │
├───────────────────────────────┬───────────────────────────────────────────────────┤
│ SESI                          │ PERANGKAT (38 HP · 500 virtual)   [cari……]        │
│ IoT — Pertemuan 5  ● aktif    │ Nama    Platform  Status  Aktivitas  Langkah   ⋯  │
│ Kode K7P2QX  [QR besar]       │ Rina    android   ● on    jalan       412   [⋯]   │
│ URL https://…trycloudflare.com│ Budi    ios       ◐ latar  —          380   [⋯]   │
│ [Akhiri sesi] [Ekspor CSV]    │ Sari    android   ● on    lompat      291   [⋯]   │
│ [Hapus data sesi]             │ ⋯ menu: kirim pesan · getar · ganti nama ·         │
├───────────────────────────────┤        keluarkan                                  │
│ TANTANGAN                     ├───────────────────────────────────────────────────┤
│ Jenis [lompat_n ▾]            │ PERINTAH KE SEMUA                                 │
│ Target [10]  Durasi [60] dtk  │ [Getar] [Warna ■ ▾] [Pengumuman: ……… ] [Kirim]    │
│ [ MULAI ]  [ Batalkan ]       │                                                   │
└───────────────────────────────┴───────────────────────────────────────────────────┘
```

## Catatan UX

- **Keterbacaan proyektor**: angka utama minimal 32 px; dashboard bisa dibaca dari baris
  belakang.
- **HP murah**: tidak ada animasi berat di HP; grafik \|a\| digambar di `<canvas>` maksimal
  10 fps.
- **Aksesibilitas**: aktivitas tidak hanya dibedakan dengan warna, tetapi juga ikon dan teks.
- **Mode gelap** mengikuti pengaturan HP.
- **Pesan galat** ditulis dalam bahasa Indonesia sederhana beserta tindakan yang bisa diambil,
  mis. "Sensor berhenti karena layar mati. Ketuk untuk melanjutkan."
