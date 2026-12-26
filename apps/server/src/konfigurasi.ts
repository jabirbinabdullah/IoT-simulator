/**
 * Konfigurasi server dari variabel lingkungan (.env).
 *
 * Semua nilai divalidasi dengan zod saat server menyala. Kalau ada yang salah, server
 * langsung berhenti dengan pesan yang jelas. Pesan galat hanya menyebut NAMA variabel,
 * tidak pernah NILAI-nya, supaya kata sandi tidak tercetak di terminal (B2).
 */
import { z } from "zod";
import { JENIS_PROXY, type JenisProxy } from "./keamanan/ip-klien.js";

/** Isi contoh di .env.example; server menolak menyala bila belum diganti. */
export const KATA_SANDI_CONTOH = "ganti-dengan-kata-sandi-kuat";

/** Variabel yang kosong ("PUBLIC_URL=") dianggap tidak diisi. */
const opsional = <T extends z.ZodType>(skema: T) =>
  z.preprocess((v) => (v === "" ? undefined : v), skema);

const skemaKonfigurasi = z.object({
  TEACHER_PASSWORD: z
    .string({ message: "wajib diisi" })
    .min(12, "minimal 12 karakter")
    .max(200, "maksimal 200 karakter")
    .refine((s) => s !== KATA_SANDI_CONTOH, "masih berisi contoh dari .env.example; ganti dulu"),
  PORT: opsional(z.coerce.number().int().min(1).max(65_535).default(3000)),
  /**
   * Alamat yang didengarkan. Bawaan 127.0.0.1: hanya bisa diakses dari laptop itu sendiri
   * dan dari cloudflared (yang juga berjalan di laptop). Isi 0.0.0.0 hanya bila sengaja
   * ingin dibuka ke jaringan lokal.
   */
  HOST: opsional(z.string().default("127.0.0.1")),
  RETENTION_DAYS: opsional(z.coerce.number().int().min(1).max(365).default(7)),
  /** URL publik tunnel, mis. https://xxxx.trycloudflare.com (untuk QR). */
  PUBLIC_URL: opsional(
    z
      .url({ protocol: /^https?$/, message: "harus URL http(s)" })
      .transform((u) => u.replace(/\/+$/, ""))
      .optional(),
  ),
  /** 1 = jendela dari perangkat virtual ikut disimpan ke database. */
  SIMPAN_VIRTUAL: opsional(z.enum(["0", "1"], { message: "isi 0 atau 1" }).default("0")),
  /** Lokasi file database, relatif terhadap folder akar proyek. */
  DB_PATH: opsional(z.string().min(1).default("data/kelas.sqlite")),
  /** Proxy di depan server: menentukan header mana yang berisi IP asli HP. */
  PROXY_MODE: opsional(z.enum(JENIS_PROXY, { message: "isi cloudflare atau tailscale" }).default("cloudflare")),
});

export interface Konfigurasi {
  kataSandiDosen: string;
  port: number;
  host: string;
  hariRetensi: number;
  urlPublik: string | null;
  simpanVirtual: boolean;
  lokasiDb: string;
  proxy: JenisProxy;
}

/** Galat konfigurasi: hanya berisi nama variabel dan alasannya. */
export class GalatKonfigurasi extends Error {
  constructor(public readonly masalah: string[]) {
    super(`Konfigurasi .env tidak valid:\n${masalah.map((m) => `  - ${m}`).join("\n")}`);
    this.name = "GalatKonfigurasi";
  }
}

export function bacaKonfigurasi(env: Record<string, string | undefined>): Konfigurasi {
  const hasil = skemaKonfigurasi.safeParse(env);
  if (!hasil.success) {
    throw new GalatKonfigurasi(
      hasil.error.issues.map((i) => `${i.path.join(".") || "(akar)"}: ${i.message}`),
    );
  }
  const k = hasil.data;
  return {
    kataSandiDosen: k.TEACHER_PASSWORD,
    port: k.PORT,
    host: k.HOST,
    hariRetensi: k.RETENTION_DAYS,
    urlPublik: k.PUBLIC_URL ?? null,
    simpanVirtual: k.SIMPAN_VIRTUAL === "1",
    proxy: k.PROXY_MODE,
    lokasiDb: k.DB_PATH,
  };
}
