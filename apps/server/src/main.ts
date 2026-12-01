/**
 * Titik masuk server: baca .env → validasi konfigurasi → dengarkan port.
 * Jalankan dari akar proyek: `npm run dev -w @iot/server`.
 */
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { bangunAplikasi, OPSI_LOGGER } from "./aplikasi.js";
import { bacaKonfigurasi, GalatKonfigurasi } from "./konfigurasi.js";

/** Folder akar proyek (tempat .env dan folder data/). */
const AKAR = fileURLToPath(new URL("../../../", import.meta.url));

const lokasiEnv = `${AKAR}.env`;
if (existsSync(lokasiEnv)) {
  // Variabel yang sudah diset di terminal tidak ditimpa oleh isi .env.
  process.loadEnvFile(lokasiEnv);
}

let konfigurasi;
try {
  konfigurasi = bacaKonfigurasi(process.env);
} catch (galat) {
  if (galat instanceof GalatKonfigurasi) {
    console.error(galat.message);
    console.error("Salin .env.example menjadi .env lalu isi nilainya.");
    process.exit(1);
  }
  throw galat;
}

const app = bangunAplikasi({ konfigurasi, logger: OPSI_LOGGER });

const berhenti = async () => {
  app.log.info("server dimatikan");
  await app.close();
  process.exit(0);
};
process.once("SIGINT", berhenti);
process.once("SIGTERM", berhenti);

await app.listen({ port: konfigurasi.port, host: konfigurasi.host });
