/**
 * Server di balik Tailscale Funnel/Serve (tahap 5.4b): proxy lokal, jadi semua soket loopback.
 * Tailscale menimpa X-Forwarded-For dengan alamat asli; header lain dari klien diteruskan.
 */
import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { bangunAplikasi } from "../aplikasi.js";
import { bukaBasisData } from "../db/basisdata.js";
import { buatRepositori } from "../db/repositori.js";
import { bacaKonfigurasi } from "../konfigurasi.js";

const SANDI = "kata-sandi-dosen-kuat";
const ASAL = "https://kelas.contoh.ts.net";
const AWAL = 1_764_480_000_000;

let app: FastifyInstance;
afterEach(async () => {
  await app?.close();
});

function siapkan(env: Record<string, string> = {}) {
  const repo = buatRepositori(bukaBasisData(":memory:"));
  app = bangunAplikasi({
    repo,
    konfigurasi: bacaKonfigurasi({ TEACHER_PASSWORD: SANDI, PUBLIC_URL: ASAL, PROXY_MODE: "tailscale", ...env }),
    jam: () => AWAL,
  });
  repo.buatSesi({ id: "sesi0001", kode: "ABC234", judul: "Kelas", dibuat_pada: AWAL });
}

/** Seperti yang sampai dari Funnel; `palsu` = header tambahan kiriman penyerang. */
const viaFunnel = (ip: string, palsu: Record<string, string> = {}) => ({
  origin: ASAL,
  "x-forwarded-for": ip,
  "tailscale-funnel-request": "?1",
  ...palsu,
});

const kirim = (url: string, headers: Record<string, string>, payload: object) =>
  app.inject({ method: "POST", url, remoteAddress: "127.0.0.1", headers, payload });

describe("di balik Tailscale", () => {
  it("login dosen dari internet tetap dibatasi, walau CF-Connecting-IP diganti-ganti", async () => {
    siapkan();
    const kode: number[] = [];
    for (let i = 0; i < 6; i++) {
      const r = await kirim("/api/dosen/login", viaFunnel("203.0.113.9", { "cf-connecting-ip": `198.51.100.${i}` }), {
        password: "salah-sekali",
      });
      kode.push(r.statusCode);
    }
    expect(kode).toEqual([401, 401, 401, 401, 401, 429]);
  });

  it("dosen di mesin server (mis. terowongan SSH) tidak dibatasi", async () => {
    siapkan();
    const kode: number[] = [];
    for (let i = 0; i < 8; i++) {
      const r = await kirim("/api/dosen/login", { origin: ASAL }, { password: "salah-sekali" });
      kode.push(r.statusCode);
    }
    expect(new Set(kode)).toEqual(new Set([401]));
  });

  it("tiap HP punya jatah gabung sendiri", async () => {
    siapkan();
    let terakhir = 0;
    // habiskan jatah satu alamat (nama salah format pun memakai jatah)
    for (let i = 0; i < 200 && terakhir !== 429; i++) {
      terakhir = (await kirim("/api/join", viaFunnel("203.0.113.9"), { code: "XXXXXX" })).statusCode;
    }
    expect(terakhir).toBe(429);
    const lain = await kirim("/api/join", viaFunnel("203.0.113.10"), {
      code: "ABC234",
      nickname: "Rina",
      platform: "android",
    });
    expect(lain.statusCode).toBe(201);
  });

  it("jatah upgrade /mqtt juga per alamat X-Forwarded-For", async () => {
    siapkan();
    await app.listen({ port: 0, host: "127.0.0.1" });
    const alamat = app.server.address();
    const port = typeof alamat === "object" && alamat ? alamat.port : 0;
    const upgrade = (ip: string, i: number) =>
      new Promise<number>((jawab) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/mqtt`, "mqtt", {
          headers: viaFunnel(ip, { "cf-connecting-ip": `198.51.100.${i % 200}` }),
        });
        ws.on("open", () => {
          ws.terminate();
          jawab(101);
        });
        ws.on("unexpected-response", (_req, res) => {
          ws.terminate();
          jawab(res.statusCode ?? 0);
        });
        ws.on("error", () => jawab(0));
      });
    let terakhir = 101;
    for (let i = 0; i < 200 && terakhir !== 429; i++) terakhir = await upgrade("203.0.113.9", i);
    expect(terakhir).toBe(429);
    expect(await upgrade("203.0.113.10", 0)).toBe(101);
  });
});

/** Seperti yang sampai dari Serve (khusus tailnet): tanpa Tailscale-Funnel-Request. */
const viaServe = (ip: string) => ({ origin: ASAL, "x-forwarded-for": ip });

const login = (headers: Record<string, string>, password = "salah-sekali") =>
  kirim("/api/dosen/login", headers, { password });

async function ulangi(n: number, headers: (i: number) => Record<string, string>) {
  const kode: number[] = [];
  for (let i = 0; i < n; i++) kode.push((await login(headers(i))).statusCode);
  return kode;
}

describe("login dosen di balik Tailscale: kasus tambahan", () => {
  it("lewat Serve (tanpa penanda Funnel) tetap dibatasi, dan alamat lain punya jatah sendiri", async () => {
    siapkan();
    expect(await ulangi(6, () => viaServe("100.64.0.9"))).toEqual([401, 401, 401, 401, 401, 429]);
    expect((await login(viaServe("100.64.0.10"), SANDI)).statusCode).toBe(204);
  });

  it("batas gagal global menolak lewat proxy, tetapi terowongan SSH tetap bisa masuk", async () => {
    siapkan();
    const kode = await ulangi(20, (i) => viaFunnel(`203.0.113.${i + 1}`));
    expect(new Set(kode)).toEqual(new Set([401]));
    expect((await login(viaFunnel("203.0.113.200"), SANDI)).statusCode).toBe(429);
    expect((await login({ origin: "http://localhost:3000" }, SANDI)).statusCode).toBe(204);
  });

  it("terowongan SSH ke port 3300: Origin localhost:3300 diterima walau PUBLIC_URL alamat ts.net", async () => {
    siapkan({ PORT: "3300", PUBLIC_URL: `${ASAL}:8447` });
    expect((await login({ origin: "http://localhost:3300" }, SANDI)).statusCode).toBe(204);
    expect((await login({ ...viaServe("100.64.0.9"), origin: `${ASAL}:8447` }, SANDI)).statusCode).toBe(204);
    // PUBLIC_URL masih :8447 saat diakses lewat 443 → ditolak (lupa mengganti sebelum kelas)
    expect((await login(viaFunnel("203.0.113.9"), SANDI)).statusCode).toBe(403);
  });

  it("PROXY_MODE salah (cloudflare di balik Tailscale): tetap dibatasi, semua berbagi satu jatah", async () => {
    siapkan({ PROXY_MODE: "cloudflare" });
    const kode = await ulangi(6, (i) => viaServe(`100.64.0.${i + 1}`));
    expect(kode).toEqual([401, 401, 401, 401, 401, 429]);
  });

  it("mode cloudflare: penanda Funnel saja sudah membuat permintaan tidak lokal", async () => {
    siapkan({ PROXY_MODE: "cloudflare" });
    const kode = await ulangi(6, () => ({ origin: ASAL, "tailscale-funnel-request": "?1" }));
    expect(kode.at(-1)).toBe(429);
  });
});
