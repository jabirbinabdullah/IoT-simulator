/**
 * Alamat IP klien yang sebenarnya, untuk rate limit per IP (B3).
 *
 * Di balik Cloudflare Tunnel, semua koneksi masuk lewat cloudflared yang berjalan di laptop,
 * jadi alamat soketnya selalu 127.0.0.1 / ::1. IP asli HP ada di header `CF-Connecting-IP`.
 *
 * Header itu bisa dipalsukan oleh siapa saja yang tersambung LANGSUNG ke server (mis. HP di
 * Wi-Fi yang sama bila HOST=0.0.0.0). Karena itu header hanya dipercaya bila soketnya berasal
 * dari loopback (berarti dari cloudflared). Koneksi lain selalu memakai alamat soketnya sendiri.
 *
 *   HP ──https──▶ Cloudflare ──tunnel──▶ cloudflared (127.0.0.1) ──▶ server
 *                 (mengisi CF-Connecting-IP)         ▲ hanya di sini header dipercaya
 */
import { isIP } from "node:net";

const NAMA_HEADER = "cf-connecting-ip";

/** Apakah alamat soket berasal dari laptop itu sendiri? */
export function dariLoopback(alamat: string | undefined): boolean {
  if (!alamat) return false;
  const a = buangAwalanIpv4Terpetakan(alamat);
  return a === "::1" || (isIP(a) === 4 && a.startsWith("127."));
}

/** "::ffff:127.0.0.1" → "127.0.0.1" (IPv4 yang dibungkus IPv6 oleh soket dual-stack). */
function buangAwalanIpv4Terpetakan(alamat: string): string {
  const m = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(alamat);
  return m?.[1] ?? alamat;
}

/**
 * IP klien yang dipakai untuk rate limit dan catatan.
 * @param alamatSoket `req.socket.remoteAddress`
 * @param headers header permintaan (nama header huruf kecil, seperti di Node/Fastify)
 */
export function ipKlien(
  alamatSoket: string | undefined,
  headers: Record<string, string | string[] | undefined>,
): string {
  const soket = buangAwalanIpv4Terpetakan(alamatSoket ?? "");
  if (dariLoopback(soket)) {
    const h = headers[NAMA_HEADER];
    // Hanya satu nilai, tanpa spasi berlebih, dan harus IP yang sah. Selain itu diabaikan.
    if (typeof h === "string") {
      const kandidat = buangAwalanIpv4Terpetakan(h.trim());
      if (isIP(kandidat) !== 0) return kandidat.toLowerCase();
    }
  }
  return soket === "" ? "tidak-diketahui" : soket.toLowerCase();
}

/**
 * Permintaan dari laptop dosen sendiri (mis. panel di http://localhost:3000): soket loopback
 * DAN tanpa header CF-Connecting-IP. Permintaan lewat tunnel juga datang dari loopback, tetapi
 * selalu membawa header itu, jadi tidak dianggap lokal. Dipakai untuk membebaskan dosen dari
 * batas login (B3, review 3.2 P4).
 */
export function permintaanLokal(
  alamatSoket: string | undefined,
  headers: Record<string, string | string[] | undefined>,
): boolean {
  return dariLoopback(alamatSoket) && headers[NAMA_HEADER] === undefined;
}

/**
 * Kunci rate limit dari sebuah IP. IPv6: satu pelanggan biasanya mendapat satu blok /64,
 * jadi yang dipakai adalah 64 bit pertamanya — kalau tidak, penyerang cukup berganti alamat
 * di dalam bloknya sendiri untuk mendapat ember baru. IPv4 dipakai apa adanya.
 */
export function kunciLajuIp(ip: string): string {
  const a = buangAwalanIpv4Terpetakan(ip);
  if (isIP(a) !== 6) return a;
  const grup = perluasIpv6(a);
  return grup ? `${grup.slice(0, 4).join(":")}::/64` : a;
}

/** Mengubah IPv6 ringkas menjadi 8 grup hex 4 digit; null bila bentuknya tidak dikenali. */
function perluasIpv6(ip: string): string[] | null {
  let alamat = ip.toLowerCase().split("%")[0] ?? "";
  // IPv4 di ekor (mis. ::ffff:1.2.3.4) → dua grup hex.
  const ekor = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(alamat);
  if (ekor) {
    const [a, b, c, d] = ekor.slice(1).map(Number) as [number, number, number, number];
    alamat =
      alamat.slice(0, ekor.index) + ((a << 8) | b).toString(16) + ":" + ((c << 8) | d).toString(16);
  }
  const [kiri = "", kanan] = alamat.split("::");
  const gKiri = kiri ? kiri.split(":") : [];
  const gKanan = kanan ? kanan.split(":") : [];
  const kosong = kanan === undefined ? 0 : 8 - gKiri.length - gKanan.length;
  const semua = [...gKiri, ...Array<string>(Math.max(0, kosong)).fill("0"), ...gKanan];
  if (semua.length !== 8) return null;
  return semua.map((g) => g.padStart(4, "0"));
}
