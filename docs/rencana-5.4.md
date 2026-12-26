# Rencana 5.4: sensor dan edge

**Status: DISETUJUI lead pada 26-12-2026**, termasuk keempat saran. **Selesai dikerjakan 26-12-2026**, menunggu merge.

Acuan: [rencana-fase5.md](rencana-fase5.md), [arsitektur.md](arsitektur.md) §6–§7,
[rencana-5.3.md](rencana-5.3.md).

## Tujuan

HP membaca sensor gerak, mengolahnya dengan `PipelineEdge`, lalu mengirim ringkasan tiap 2 detik
lewat klien MQTT dari 5.3. Layar dijaga menyala. HP tanpa sensor menjadi penonton.

## Alur data

```mermaid
flowchart LR
  subgraph HP["di HP (data mentah berhenti di sini)"]
    A["devicemotion<br/>(atau sumber tiruan, mode dev)"] --> B["sumber sensor<br/>saring null, beri waktu"]
    B --> C["PipelineEdge<br/>jendela 2 dtk"]
    C --> T["tampilan:<br/>aktivitas, langkah"]
  end
  C -->|"hanya telemetri"| Q["klien MQTT (5.3)<br/>antrean 30"]
  Q --> S["server kelas"]
```

## Keadaan

```mermaid
stateDiagram-v2
  [*] --> IzinSensor
  IzinSensor --> Menunggu: tombol diketuk, izin diberikan
  IzinSensor --> Penonton: izin ditolak
  Menunggu --> Aktif: sampel sah pertama (kirim online)
  Menunggu --> Penonton: 3 dtk tanpa sampel
  Aktif --> Latar: halaman tersembunyi (kirim latar)
  Latar --> Menunggu: halaman tampil lagi
  Aktif --> Menunggu: 3 dtk tanpa sampel (kirim latar)
  Penonton --> IzinSensor: ketuk "Coba lagi"
```

Selain `Aktif`, HP berstatus `latar` di server.

## Berkas

| Berkas (di `apps/web/src/`) | Isi | Bisa dites tanpa browser |
|---|---|---|
| `sensor/izin.ts` | izin sensor (iOS dan lainnya) | ya |
| `sensor/sumber.ts` | `devicemotion` → sampel dengan waktu | ya |
| `sensor/layar-menyala.ts` | Wake Lock | ya |
| `sensor/baterai.ts` | simpan level baterai terakhir | ya |
| `sensor/pengendali.ts` | diagram keadaan di atas, pipeline, kirim | ya |
| `sensor/tiruan.ts` | sumber sinyal tiruan dari `buatSinyal`, hanya mode dev | ya |
| `LayarSesi.vue` | tombol izin, status, aktivitas, langkah | di browser |
| `apps/server/src/mqtt/kontrak-sensor.test.ts` | sinyal sintetis → pipeline → klien → broker asli | ya |

Server, skema pesan, database, dan `packages/shared` tidak diubah. Tanpa dependensi baru.

## Aturan teknis

- **Izin iOS:** `requestPermission()` dipanggil langsung di ketukan, tanpa `await` sebelumnya.
  Bila fungsinya tidak ada (Android, laptop), langsung dengarkan sensor.
- **Ada sensor?** Adanya `DeviceMotionEvent` belum cukup (laptop bisa mengirim nilai `null`).
  Harus ada sampel sah dalam 3 detik.
- **Waktu sampel:** dari `event.timeStamp`, dengan titik awal dihitung ulang tiap sensor mulai
  atau dilanjutkan (jam halaman bisa tertinggal sesudah HP tidur). Waktu yang dikirim tetap jam
  HP; server yang mengoreksi selisihnya.
- **Halaman tersembunyi:** sampel diabaikan, pipeline `reset()`, kirim `latar`.
- **Wake Lock:** diminta saat sensor mulai dan tiap halaman tampil lagi. Bila gagal atau tidak
  didukung, sensor tetap jalan dan muncul saran "Jaga layar tetap menyala".
- **Baterai:** `getBattery()` dibaca di belakang; tidak didukung → `null`.
- **Privasi:** hanya `hasil.telemetri` yang dikirim. Sampel, `skor`, dan `langkah_terdeteksi`
  tetap di HP (ada tesnya).
- **Ketahanan:** pipeline dibungkus `try/catch`; layar diperbarui per jendela, bukan per sampel.
- **Muat ulang:** `seq` mulai dari 0 lagi. Aman: server memulai ulang pelacakan `seq` di tiap
  koneksi baru (aturan K4).
- **Selesai:** keluar atau sesi berakhir → pendengar, pewaktu, dan Wake Lock dilepas.
- **Sumber tiruan:** `?tiruan=jalan` di server pengembangan saja; tidak ikut build produksi.

## Urutan kerja (satu PR, tes dulu)

1. Sumber sensor, izin, dan waktu sampel.
2. Pengendali keadaan dan pipeline, lalu tes kontrak ke broker asli.
3. Wake Lock dan baterai.
4. Tampilan minimal dan sumber tiruan.
5. Uji browser, review keamanan, agen tester, `ci-local.ps1`.

## Selesai bila

- Tiap aturan di atas punya tes atau bukti di browser.
- Telemetri dari sinyal sintetis diterima broker asli tanpa penolakan, termasuk sesudah muat ulang.
- Mode dev dengan sumber tiruan tampil benar di panel data server.
- Di **build produksi** dengan CSP aktif, `DeviceMotionEvent` buatan dari konsol Chrome
  menghasilkan telemetri (menguji pendengar asli).
- Sumber tiruan tidak ada di `dist`; `/hp` tetap < 200 KB gzip.

## Batasan yang diketahui

- Izin iOS, Wake Lock, dan laju sampel sungguhan baru terbukti di HP asli (5.7).
- Ambang klasifikasi belum dikalibrasi (5.7).
- Sensor dan Wake Lock hanya jalan lewat HTTPS (tunnel) atau `localhost`, tidak lewat
  `http://<IP laptop>`.
- Peringatan "Periksa jam HP" memakai selisih jam saat bergabung, jadi tetap tampil sesudah jam
  dibetulkan.
- Bila peramban melepas Wake Lock selagi halaman tetap tampil, kuncinya baru diminta lagi saat
  sensor mulai atau halaman tampil lagi.
- Soket yang sudah mati sesudah HP tidur tetapi belum terdeteksi bisa menghilangkan telemetri
  (QoS 0) sampai keepalive menyadarinya.
- Sambung segera tidak punya jarak minimal: tiap halaman tampil lagi bisa menambah satu percobaan.
- Angka langkah di layar mulai dari 0 sesudah muat ulang.

## Hasil uji (26-12-2026)

| Uji | Hasil |
|---|---|
| `scripts/ci-local.ps1` (instal, tipe, 2975 tes, build, pindai rahasia) | hijau |
| Build produksi + CSP: ketuk tombol, `DeviceMotionEvent` buatan dari konsol | "Jalan", diterima server, tanpa pelanggaran CSP |
| Halaman tersembunyi lalu tampil (`document.hidden` ditimpa dari konsol) | `latar`, tanpa telemetri, lalu aktif lagi |
| Event dihentikan | 3 dtk menunggu, lalu penonton |
| Muat ulang, sensor diketuk lagi | `seq` dari 0 diterima, tanpa penolakan |
| Server pengembangan `hp.html?tiruan=lari` | "lari" tampil di data server |
| Wake Lock asli Chrome: diketuk, lalu sembunyi-tampil cepat | kunci lama dilepas, kunci baru dipegang, tanpa saran |
| Selisih jam di simpanan dibuat 1 hari, lalu muat ulang | "Periksa jam HP" tampil |
| Sesi diakhiri dosen selagi sensor aktif | ke layar gabung, kunci layar dilepas, tanpa baris baru |
| Ukuran `/hp` | ±159 KB gzip; kata "tiruan" tidak ada di `dist` |

Uji browser diulang pada build sesudah perbaikan kunci layar.

Agen tester menemukan satu bug (kunci layar tidak diminta lagi sesudah sembunyi lalu tampil cepat):
sudah diperbaiki dengan tes. Review keamanan: tidak ada temuan Kritis, Tinggi, atau Sedang; dua
catatan Rendah (jarak sambung segera di atas; `ci-local.ps1` belum memeriksa sendiri bahwa sumber
tiruan tidak masuk `dist`).

## Keputusan lead (semua saran disetujui)

1. **Tampilan minimal dulu** (tombol izin, status sensor, aktivitas, langkah); tampilan penuh di
   5.5. *Saran: setuju.*
2. **Sesudah muat ulang, sensor diketuk lagi** di semua HP, supaya perilakunya seragam.
   *Saran: setuju.*
3. **Peringatan "Periksa jam HP"** bila jam meleset 1 hari atau lebih: mulai 5.4 data HP itu
   benar-benar ditolak server. *Saran: masukkan.*
4. **Sambung ulang segera** saat halaman tampil lagi, tanpa menunggu jeda sampai 30 detik
   (tambahan kecil di klien 5.3). *Saran: masukkan.*

## Di luar cakupan

Grafik dan tab Sensor/Aplikasi (5.5), aktuator (5.6), kalibrasi dan uji HP asli (5.7).
