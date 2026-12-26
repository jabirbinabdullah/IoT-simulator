/**
 * Arti kode CONNACK. 5 = token tidak berlaku (dikeluarkan atau sesi selesai). 2 dan 6 = bug di
 * klien, mengulang tidak akan menolong. Selain itu (termasuk galat jaringan) dicoba lagi.
 */
export function keputusanConnack(kode: unknown): "tidak_berlaku" | "rusak" | null {
  if (kode === 5) return "tidak_berlaku";
  return kode === 2 || kode === 6 ? "rusak" : null;
}
