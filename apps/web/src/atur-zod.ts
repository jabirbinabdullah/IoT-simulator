/**
 * WAJIB diimpor paling awal, sebelum skema dari @iot/shared dibuat: zod membaca pengaturan ini
 * saat skema dibuat. Tanpa ini zod mencoba `new Function`, yang dilarang CSP halaman HP.
 */
import { z } from "zod";

z.config({ jitless: true });
