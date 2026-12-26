/** Pesan dari server: topik harus persis milik HP ini, dan isinya lolos skema (ADR-007). */
import {
  skemaPerintah,
  skemaSiaran,
  skemaStatistik,
  topikPerangkat,
  topikSesi,
  type Perintah,
  type Siaran,
  type Statistik,
} from "@iot/shared";

export type PesanMasuk =
  | { jenis: "perintah"; pesan: Perintah }
  | { jenis: "siaran"; pesan: Siaran }
  | { jenis: "statistik"; pesan: Statistik };

export function uraiPesan(
  topik: string,
  isi: Uint8Array,
  saya: { sesiId: string; deviceId: string },
): PesanMasuk | null {
  // Pesan kosong dipakai server untuk menghapus statistik retained saat sesi berakhir.
  if (isi.length === 0) return null;
  let data: unknown;
  try {
    data = JSON.parse(new TextDecoder().decode(isi));
  } catch {
    return null;
  }
  if (topik === topikPerangkat(saya.sesiId, saya.deviceId, "perintah")) {
    const hasil = skemaPerintah.safeParse(data);
    return hasil.success ? { jenis: "perintah", pesan: hasil.data } : null;
  }
  if (topik === topikSesi(saya.sesiId, "siaran")) {
    const hasil = skemaSiaran.safeParse(data);
    return hasil.success ? { jenis: "siaran", pesan: hasil.data } : null;
  }
  if (topik === topikSesi(saya.sesiId, "statistik")) {
    const hasil = skemaStatistik.safeParse(data);
    return hasil.success ? { jenis: "statistik", pesan: hasil.data } : null;
  }
  return null;
}
