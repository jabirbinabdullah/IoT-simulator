/** Jeda sambung ulang: batas atas 1, 2, 4, … 30 detik, dipilih acak (sekelas bisa serentak). */
const JEDA_AWAL_MS = 1000;
const JEDA_MAKS_MS = 30_000;
/** Koneksi harus bertahan selama ini sebelum jeda kembali ke awal. */
export const JEDA_STABIL_MS = 30_000;

export function jedaSambungUlang(percobaan: number, acak: () => number = Math.random): number {
  return Math.round(acak() * Math.min(JEDA_AWAL_MS * 2 ** percobaan, JEDA_MAKS_MS));
}
