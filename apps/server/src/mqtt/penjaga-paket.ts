/**
 * Penjaga ukuran paket MQTT (review 3.5, temuan T1).
 *
 * Masalah: `maxPayload` di ws hanya membatasi SATU pesan WebSocket. Pesan-pesan itu disambung
 * menjadi satu aliran byte, dan pengurai MQTT di Aedes terus menampung byte sampai jumlahnya
 * sama dengan "remaining length" di header paket (bisa ±256 MB), SEBELUM login dicek.
 * Satu koneksi tanpa token bisa menghabiskan memori laptop dosen.
 *
 * Penjaga ini duduk di antara WebSocket dan Aedes. Ia hanya MEMBACA header tetap setiap paket
 * (1 byte jenis + panjang sisa berupa varint 1–4 byte) dan meneruskan semua byte apa adanya.
 * Bila panjang sisa > batas, atau varint rusak, koneksi langsung diputus sebelum isi paket
 * sempat ditampung siapa pun.
 *
 *   byte:  [jenis][varint panjang sisa (1–4)][isi sepanjang panjang sisa] [jenis] ...
 *   status:  jenis → panjang ──(>batas? putus)──► isi ──(habis)──► jenis ...
 */
import { Transform, type TransformCallback } from "node:stream";

/**
 * Batas panjang sisa satu paket MQTT. Paket sah terbesar: CONNECT dengan Last Will 1 KB
 * (±1,2 KB) atau PUBLISH 1 KB + topik. 2 KB memberi cadangan cukup.
 */
export const MAKS_PAKET_MQTT = 2048;

export class GalatPaketTerlaluBesar extends Error {
  constructor(alasan: "terlalu_besar" | "panjang_rusak") {
    super(alasan === "terlalu_besar" ? "paket MQTT melebihi batas" : "panjang paket MQTT rusak");
    this.name = "GalatPaketTerlaluBesar";
  }
}

type Status = "jenis" | "panjang" | "isi";

export class PenjagaPaketMqtt extends Transform {
  private status: Status = "jenis";
  private panjang = 0;
  private pengali = 1;
  private byteVarint = 0;
  private sisaIsi = 0;

  constructor(private readonly batas: number = MAKS_PAKET_MQTT) {
    super();
  }

  override _transform(potongan: Buffer, _enc: BufferEncoding, selesai: TransformCallback): void {
    let i = 0;
    while (i < potongan.length) {
      if (this.status === "jenis") {
        i++; // byte jenis paket; isinya tidak penting di sini
        this.status = "panjang";
        this.panjang = 0;
        this.pengali = 1;
        this.byteVarint = 0;
      } else if (this.status === "panjang") {
        const b = potongan[i++]!;
        this.byteVarint++;
        this.panjang += (b & 0x7f) * this.pengali;
        this.pengali *= 128;
        if (this.panjang > this.batas) return selesai(new GalatPaketTerlaluBesar("terlalu_besar"));
        if (b & 0x80) {
          // varint MQTT paling panjang 4 byte
          if (this.byteVarint >= 4) return selesai(new GalatPaketTerlaluBesar("panjang_rusak"));
        } else {
          this.sisaIsi = this.panjang;
          this.status = this.sisaIsi === 0 ? "jenis" : "isi";
        }
      } else {
        const ambil = Math.min(this.sisaIsi, potongan.length - i);
        i += ambil;
        this.sisaIsi -= ambil;
        if (this.sisaIsi === 0) this.status = "jenis";
      }
    }
    selesai(null, potongan);
  }
}
