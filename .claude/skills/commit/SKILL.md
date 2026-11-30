---
name: commit
description: Simpan perubahan ke Git dengan pesan commit yang singkat dan jelas. Gunakan setelah satu tugas selesai dan tesnya lulus, atau saat pengguna mengetik /commit.
---

# Commit

Simpan pekerjaan yang sudah selesai ke Git dengan aman.

## Langkah
1. Jalankan `git status` dan `git diff --stat` untuk melihat apa yang berubah.
2. Periksa keamanan sebelum commit:
   - Tidak ada file `.env`, `*.sqlite`, atau file berisi kata sandi/token yang akan masuk.
   - Jika ada, BERHENTI dan beri tahu pengguna.
3. Jalankan `npm test`. Jika ada tes yang gagal, BERHENTI dan laporkan. Jangan commit kode
   yang tesnya merah.
4. Tambahkan file yang relevan dengan nama file (hindari `git add -A` bila ada file yang tidak
   dikenal).
5. Tulis pesan commit:
   - Baris pertama ≤ 72 karakter, bahasa Indonesia, kalimat perintah, dengan awalan jenis:
     `fitur:`, `perbaikan:`, `tes:`, `dok:`, `setup:`, `refaktor:`, atau `keamanan:`.
     Contoh: `fitur: klasifikasi aktivitas jalan/lari di pipeline edge`
   - Baris kosong, lalu 1–3 poin singkat tentang APA dan MENGAPA (bukan bagaimana).
   - Akhiri dengan baris atribusi yang diminta sistem (jika ada).
6. Jalankan commit, lalu `git log --oneline -1`.

## Laporan ke pengguna
Commit adalah pekerjaan rutin: laporkan cukup satu atau dua baris, misalnya
"Tersimpan: `a1b2c3d setup: kerangka proyek` (12 file)."
