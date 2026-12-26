/** Kode galat (docs/skema-pesan.md §7) menjadi kalimat berisi tindakan yang bisa diambil. */

// Map, bukan objek biasa: kodenya datang dari jaringan ("toString", "__proto__").
const PESAN = new Map([
  ["permintaan_tidak_valid", "Periksa isian kode dan nama."],
  ["nama_tidak_pantas", "Nama ini tidak bisa dipakai, pilih nama lain."],
  ["join_dikunci", "Join sedang ditutup dosen."],
  ["sesi_penuh", "Sesi sudah penuh. Beri tahu dosen."],
  ["kode_tidak_ditemukan", "Kode tidak ditemukan atau sesinya sudah selesai."],
  ["nama_dipakai", "Nama sudah dipakai. Pilih nama lain."],
  ["kesalahan_server", "Server bermasalah. Coba lagi."],
  ["jaringan", "Server tidak bisa dihubungi. Periksa internet, lalu coba lagi."],
]);

export function pesanGalat(kode: string, tungguDtk?: number): string {
  if (kode === "terlalu_sering") return `Terlalu banyak percobaan. Coba lagi dalam ${tungguDtk} detik.`;
  return PESAN.get(kode) ?? "Gagal bergabung. Coba lagi.";
}
