/**
 * Alamat IP klien yang sebenarnya, untuk rate limit per IP (B3).
 *
 * Di balik tunnel, semua koneksi masuk lewat proxy yang berjalan di mesin server, jadi alamat
 * soketnya selalu 127.0.0.1 / ::1. IP asli HP ada di header, tergantung proxy (PROXY_MODE):
 *   cloudflare : CF-Connecting-IP (cloudflared)
 *   tailscale  : X-Forwarded-For (Tailscale Serve/Funnel menimpanya dengan alamat asli)
 *
 * Header lain diteruskan proxy apa adanya, jadi hanya header milik mode yang dipilih yang dibaca,
 * dan hanya bila soketnya loopback. Koneksi lain selalu memakai alamat soketnya sendiri.
 *
 *   HP ──https──▶ Cloudflare / Tailscale ──▶ proxy (127.0.0.1) ──▶ server
 *                                                  ▲ hanya di sini header dipercaya
 */
import { isIP } from "node:net";

export const JENIS_PROXY = ["cloudflare", "tailscale"] as const;
export type JenisProxy = (typeof JENIS_PROXY)[number];

const HEADER_IP: Record<JenisProxy, string> = {
  cloudflare: "cf-connecting-ip",
  tailscale: "x-forwarded-for",
};
/** Salah satu saja ada berarti permintaan datang lewat proxy. */
const PENANDA_PROXY = ["cf-connecting-ip", "x-forwarded-for", "tailscale-funnel-request"] as const;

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
  proxy: JenisProxy,
): string {
  const soket = buangAwalanIpv4Terpetakan(alamatSoket ?? "");
  // Penanda Funnel pada mode cloudflare berarti PROXY_MODE salah setel: CF-Connecting-IP di situ
  // kiriman klien.
  const salahSetel = proxy === "cloudflare" && headers["tailscale-funnel-request"] !== undefined;
  if (dariLoopback(soket) && !salahSetel) {
    const h = headers[HEADER_IP[proxy]];
    // Hanya satu nilai, tanpa spasi berlebih, dan harus IP yang sah. Selain itu diabaikan.
    if (typeof h === "string") {
      const kandidat = buangAwalanIpv4Terpetakan(h.trim());
      if (isIP(kandidat) !== 0) return kandidat.toLowerCase();
    }
  }
  return soket === "" ? "tidak-diketahui" : soket.toLowerCase();
}

/**
 * Permintaan dari mesin server sendiri (mis. panel di http://localhost:3000, atau terowongan SSH):
 * soket loopback DAN tanpa penanda proxy. Permintaan lewat tunnel juga datang dari loopback, tetapi
 * selalu membawa penandanya. Semua penanda diperiksa apa pun PROXY_MODE, supaya salah setel tidak
 * melepas batas login dosen. Dipakai untuk membebaskan dosen dari batas login (B3, review 3.2 P4).
 */
export function permintaanLokal(
  alamatSoket: string | undefined,
  headers: Record<string, string | string[] | undefined>,
): boolean {
  return dariLoopback(alamatSoket) && PENANDA_PROXY.every((nama) => headers[nama] === undefined);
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
