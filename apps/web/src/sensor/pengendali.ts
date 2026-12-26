/**
 * Keadaan sensor HP (diagram di docs/rencana-5.4.md), pipeline edge, dan pengiriman.
 *
 *   izin → menunggu → aktif          online hanya saat "aktif", selain itu latar
 *             ↓  ↘      ↓
 *          penonton    latar (halaman tersembunyi)
 *
 * Juga dipakai tes broker asli di apps/server, jadi tidak boleh bergantung pada DOM.
 */
import { PipelineEdge, type HasilJendela, type Sampel } from "@iot/shared";
import type { Klien } from "../klien/klien-mqtt.js";
import type { HasilIzin } from "./izin.js";
import type { LayarMenyala } from "./layar-menyala.js";
import type { SumberSensor } from "./sumber.js";

export const BATAS_TANPA_SAMPEL_MS = 3000;

export type KeadaanSensor = "izin" | "menunggu" | "aktif" | "latar" | "penonton";

export interface Halaman {
  tersembunyi(): boolean;
  /** Panggil `berubah` tiap halaman disembunyikan atau tampil; hasilnya fungsi untuk melepas. */
  pantau(berubah: () => void): () => void;
}

export interface OpsiPengendali {
  sumber: SumberSensor;
  klien: Pick<Klien, "kirimTelemetri" | "aturKeadaan" | "sambungSegera">;
  halaman: Halaman;
  bacaBaterai?: () => number | null;
  layar?: LayarMenyala;
  pada: {
    keadaan(k: KeadaanSensor): void;
    /** satu kali per jendela, untuk tampilan */
    hasil(h: HasilJendela): void;
  };
}

export interface Pengendali {
  /**
   * Panggil langsung di ketukan: `nyalakan(mintaIzin(...))`. Diabaikan bila sensor sudah jalan
   * atau izin masih ditunggu.
   */
  nyalakan(izin: Promise<HasilIzin>): Promise<void>;
  hentikan(): void;
}

export function buatPengendali(opsi: OpsiPengendali): Pengendali {
  // Satu pipeline selama halaman terbuka, supaya `seq` tidak kembali ke 0 di koneksi yang sama.
  const pipa = new PipelineEdge({ bacaBaterai: opsi.bacaBaterai });
  let keadaan: KeadaanSensor = "izin";
  let online = false;
  let menungguIzin = false;
  let berhenti = false;
  let lepasSumber: (() => void) | null = null;
  let pewaktu: ReturnType<typeof setTimeout> | undefined;

  const ubah = (k: KeadaanSensor) => {
    if (k === keadaan) return;
    keadaan = k;
    opsi.pada.keadaan(k);
    if ((k === "aktif") === online) return;
    online = !online;
    opsi.klien.aturKeadaan(online ? "online" : "latar");
  };

  const lepas = () => {
    clearTimeout(pewaktu);
    lepasSumber?.();
    lepasSumber = null;
    pipa.reset();
  };

  const awasi = () => {
    clearTimeout(pewaktu);
    pewaktu = setTimeout(sunyi, BATAS_TANPA_SAMPEL_MS);
  };

  const terima = (s: Sampel) => {
    awasi();
    ubah("aktif");
    try {
      const h = pipa.tambah(s);
      if (!h) return;
      // Hanya telemetri yang keluar dari HP.
      opsi.klien.kirimTelemetri(h.telemetri);
      opsi.pada.hasil(h);
    } catch {
      pipa.reset();
    }
  };

  const dengarkan = () => {
    lepas();
    // Keadaan diubah dulu: sumber boleh langsung mengirim sampel.
    ubah("menunggu");
    opsi.layar?.minta();
    lepasSumber = opsi.sumber.mulai(terima);
    awasi();
  };

  function sunyi(): void {
    // Sensor yang sempat jalan diberi satu kesempatan lagi, dengan titik waktu baru.
    if (keadaan === "aktif") return dengarkan();
    lepas();
    opsi.layar?.lepas();
    ubah("penonton");
  }

  const lepasPantau = opsi.halaman.pantau(() => {
    if (opsi.halaman.tersembunyi()) {
      if (keadaan !== "menunggu" && keadaan !== "aktif") return;
      lepas();
      opsi.layar?.lepas();
      ubah("latar");
    } else {
      opsi.klien.sambungSegera();
      if (keadaan === "latar") dengarkan();
    }
  });

  return {
    async nyalakan(izin) {
      if (berhenti || menungguIzin || (keadaan !== "izin" && keadaan !== "penonton")) return;
      menungguIzin = true;
      const hasil = await izin;
      menungguIzin = false;
      if (berhenti) return;
      if (hasil === "ditolak") ubah("penonton");
      else if (opsi.halaman.tersembunyi()) ubah("latar");
      else dengarkan();
    },
    hentikan() {
      berhenti = true;
      lepas();
      opsi.layar?.lepas();
      lepasPantau();
    },
  };
}
