/**
 * Titik masuk server: baca .env → validasi konfigurasi → buka database (+ migrasi,
 * retensi) → dengarkan port. Jalankan dari akar proyek: `npm run dev -w @iot/server`.
 */
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bangunAplikasi, OPSI_LOGGER } from "./aplikasi.js";
import { bukaBasisData, hapusSesiKedaluwarsa } from "./db/basisdata.js";
import { buatRepositori } from "./db/repositori.js";
import { bacaKonfigurasi, GalatKonfigurasi } from "./konfigurasi.js";

/** Folder akar proyek (tempat .env dan folder data/). */
const AKAR = fileURLToPath(new URL("../../../", import.meta.url));

const lokasiEnv = resolve(AKAR, ".env");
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

const db = bukaBasisData(resolve(AKAR, konfigurasi.lokasiDb));
const repo = buatRepositori(db);
const app = bangunAplikasi({
  konfigurasi,
  repo,
  logger: OPSI_LOGGER,
  penggerakVirtual: true,
  folderWeb: resolve(AKAR, "apps/web/dist"),
});

const dihapus = hapusSesiKedaluwarsa(db, Date.now(), konfigurasi.hariRetensi);
app.log.info(
  { sesi_dihapus: dihapus, retensi_hari: konfigurasi.hariRetensi },
  "retensi: sesi lama dibersihkan",
);

const berhenti = async () => {
  app.log.info("server dimatikan");
  await app.close();
  db.close();
  process.exit(0);
};
process.once("SIGINT", berhenti);
process.once("SIGTERM", berhenti);

await app.listen({ port: konfigurasi.port, host: konfigurasi.host });
