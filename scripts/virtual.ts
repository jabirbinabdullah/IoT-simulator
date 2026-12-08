/**
 * Kendali perangkat virtual dari terminal (tugas 4.3). Server harus sudah menyala.
 *
 *   npm run virtual -- sesi "Judul" | tambah 500 | hapus | status
 *
 * Kata sandi dan port dibaca dari .env; isi lengkapnya di apps/server/src/virtual/perintah-skrip.ts.
 */
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { bacaKonfigurasi, GalatKonfigurasi } from "../apps/server/src/konfigurasi.js";
import { jalankanPerintahVirtual, memakaiProxy } from "../apps/server/src/virtual/perintah-skrip.js";

const lokasiEnv = fileURLToPath(new URL("../.env", import.meta.url));
// Variabel yang sudah diset di terminal tidak ditimpa oleh isi .env.
if (existsSync(lokasiEnv)) process.loadEnvFile(lokasiEnv);

if (memakaiProxy(process.env, process.execArgv)) {
  console.error("Node disetel memakai proxy (NODE_USE_ENV_PROXY / --use-env-proxy). Matikan dulu, supaya kata sandi tidak lewat proxy.");
  process.exit(1);
}

try {
  const k = bacaKonfigurasi(process.env);
  process.exitCode = await jalankanPerintahVirtual(process.argv.slice(2), {
    port: k.port,
    kataSandi: k.kataSandiDosen,
    ambil: fetch,
    tulis: (baris) => console.log(baris),
  });
} catch (galat) {
  if (!(galat instanceof GalatKonfigurasi)) throw galat;
  console.error(galat.message);
  process.exitCode = 1;
}
