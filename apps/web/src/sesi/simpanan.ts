/**
 * Sesi yang tersimpan di sessionStorage (token hanya boleh ada di sini), supaya muat ulang
 * tidak membuat perangkat baru. Bila penyimpanan peramban menolak, simpanan tetap ada di
 * memori selama halaman terbuka.
 */
import { kodeJoin, skemaJoinJawaban } from "@iot/shared";
import { z } from "zod";

export const KUNCI_SIMPANAN = "kelas-iot.sesi";

const skemaSesiTersimpan = z.strictObject({
  code: kodeJoin,
  ...skemaJoinJawaban.omit({ server_time: true }).shape,
  selisih_jam_ms: z.int(),
});

export type SesiTersimpan = z.infer<typeof skemaSesiTersimpan>;

type Gudang = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export interface Simpanan {
  baca(): SesiTersimpan | null;
  simpan(sesi: SesiTersimpan): void;
  hapus(): void;
}

/** `ambilGudang` berupa fungsi karena mengakses window.sessionStorage saja bisa melempar galat. */
export function buatSimpanan(ambilGudang: () => Gudang): Simpanan {
  let memori: SesiTersimpan | null = null;
  const coba = <T>(kerja: (gudang: Gudang) => T): T | undefined => {
    try {
      return kerja(ambilGudang());
    } catch {
      return undefined;
    }
  };
  const hapus = () => {
    memori = null;
    coba((g) => g.removeItem(KUNCI_SIMPANAN));
  };

  return {
    baca() {
      const mentah = coba((g) => g.getItem(KUNCI_SIMPANAN));
      if (!mentah) return memori;
      try {
        return skemaSesiTersimpan.parse(JSON.parse(mentah));
      } catch {
        hapus();
        return null;
      }
    },
    simpan(sesi) {
      memori = sesi;
      const tersimpan = coba((g) => {
        g.setItem(KUNCI_SIMPANAN, JSON.stringify(sesi));
        return true;
      });
      // Menulis ditolak: isi lama dibuang supaya tidak terbaca menggantikan sesi ini.
      if (!tersimpan) coba((g) => g.removeItem(KUNCI_SIMPANAN));
    },
    hapus,
  };
}

/** Simpanan dipakai bila kodenya sama dengan di alamat, atau alamat tanpa kode (rencana 5.2). */
export function pilihLayar(kodeAlamat: string | null, sesi: SesiTersimpan | null): SesiTersimpan | null {
  return sesi && (kodeAlamat === null || kodeAlamat === sesi.code) ? sesi : null;
}

// Pesan terlambat dari klien perangkat lama tidak boleh mengubah simpanan perangkat lain.

export function hapusMilik(simpanan: Simpanan, deviceId: string): void {
  if (simpanan.baca()?.device_id === deviceId) simpanan.hapus();
}

export function gantiNama(simpanan: Simpanan, deviceId: string, nama: string): void {
  const sesi = simpanan.baca();
  if (sesi?.device_id === deviceId) simpanan.simpan({ ...sesi, nickname: nama });
}
