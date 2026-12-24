/**
 * Cek tipe aplikasi HP (.vue dan .ts) dengan vue-tsc.
 *
 * Proyek memakai TypeScript 7, yang tidak lagi punya API kompiler yang dibutuhkan vue-tsc.
 * Karena itu apps/web memakai TypeScript 6 sendiri. vue-tsc dipasang di node_modules akar dan
 * bawaannya akan memuat TypeScript 7, jadi di sini lokasi kompilernya ditunjuk langsung.
 */
const versi = require("typescript/package.json").version;
if (!versi.startsWith("6.")) {
  console.error(`cek-tipe: apps/web harus memakai TypeScript 6, yang ditemukan ${versi}.`);
  process.exit(1);
}
require("vue-tsc").run(require.resolve("typescript/lib/tsc"));
