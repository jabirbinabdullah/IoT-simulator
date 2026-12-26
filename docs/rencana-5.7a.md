# Rencana 5.7a: rekam sensor untuk kalibrasi (dimajukan)

**Status: DISETUJUI lead pada 26-12-2026** (pilihan A: mode rekam).

## Kenapa

Di HP Android 14, jalan dengan tangan mengayun terbaca "Tidak dikenali" (irama yang menonjol
0,5–0,9 Hz, di bawah batas jalan 1,2 Hz) dan penghitung lompatan tetap 0. Angka ringkasan tidak
cukup untuk menyetel ambang lompatan; sinyal mentahnya diperlukan.

## Pengecualian aturan data mentah

Aturan "data sensor mentah tidak meninggalkan HP" tetap berlaku untuk aplikasi. Pengecualian
hanya untuk `alat/rekam/`, dengan syarat:

- halaman terpisah: bukan bagian aplikasi, tidak ikut build;
- hanya merekam gerakan dosen sendiri;
- tidak mengirim apa pun (diblokir CSP halaman); berkas dipindahkan sendiri oleh dosen.

```mermaid
flowchart LR
  H["HP dosen<br/>/rekam"] -->|unduh| F["rekaman-sensor.json"]
  F -->|"kabel / Taildrop, oleh dosen"| L["laptop"]
  L --> T["tes ambang di packages/shared"]
```

## Cara pakai (PC)

Halaman ini memakai port dan pemetaan `:8447` yang sudah ada, jadi server kelas dimatikan dulu:

```
systemctl --user stop iot-kelas
node ~/iot-simulator/alat/rekam/sajikan.mjs     # buka https://<pc>.ts.net:8447/rekam di HP
systemctl --user start iot-kelas                # sesudah selesai
```

## Sesudah rekaman ada

Tes yang memutar ulang rekaman lewat `PipelineEdge` (merah dulu), lalu ambang dan algoritma
disetel. Perubahan algoritma diajukan dulu ke lead.
