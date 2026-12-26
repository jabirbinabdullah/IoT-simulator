import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { bangunAplikasi } from "../aplikasi.js";
import { bukaBasisData } from "../db/basisdata.js";
import { buatRepositori } from "../db/repositori.js";
import { bacaKonfigurasi } from "../konfigurasi.js";

const konfigurasi = bacaKonfigurasi({ TEACHER_PASSWORD: "kata-sandi-dosen-kuat" });
const HTML = "<!doctype html><title>Kelas IoT</title>";

/** Folder contoh: `dist` berisi hasil build tiruan, dengan berkas rahasia di sebelahnya. */
let induk: string;
let dist: string;
beforeAll(() => {
  induk = mkdtempSync(join(tmpdir(), "web-uji-"));
  dist = join(induk, "dist");
  mkdirSync(join(dist, "assets"), { recursive: true });
  writeFileSync(join(induk, "rahasia.js"), "RAHASIA");
  writeFileSync(join(dist, "hp.html"), HTML);
  writeFileSync(join(dist, "assets", "hp-Ab1_-x.js"), "console.log(1)");
  writeFileSync(join(dist, "assets", "hp-Ab1.css"), "main{}");
  writeFileSync(join(dist, "assets", "hp-Ab1.js.map"), "RAHASIA");
  writeFileSync(join(dist, "manifest.webmanifest"), "{}");
  writeFileSync(join(dist, "ikon-192.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  writeFileSync(join(dist, ".env"), "RAHASIA");
  writeFileSync(join(dist, "gambar.svg"), "<svg>RAHASIA</svg>");
});
afterAll(() => rmSync(induk, { recursive: true, force: true }));

let app: FastifyInstance;
afterEach(async () => {
  await app?.close();
});

async function buat(folderWeb: string | undefined = dist) {
  app = bangunAplikasi({
    repo: buatRepositori(bukaBasisData(":memory:")),
    konfigurasi,
    ...(folderWeb !== undefined ? { folderWeb } : {}),
  });
  await app.ready();
  return app;
}

describe("menyajikan aplikasi HP", () => {
  it("GET /hp menjawab halaman dengan header keamanan", async () => {
    await buat();
    const res = await app.inject("/hp");
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe(HTML);
    expect(res.headers["content-type"]).toBe("text/html; charset=utf-8");
    expect(res.headers["cache-control"]).toBe("no-cache");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["referrer-policy"]).toBe("no-referrer");
    expect(res.headers["content-security-policy"]).toBe(
      "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; " +
        "connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; " +
        "frame-ancestors 'none'",
    );
  });

  it.each([
    ["/assets/hp-Ab1_-x.js", "text/javascript; charset=utf-8", "public, max-age=31536000, immutable"],
    ["/assets/hp-Ab1.css", "text/css; charset=utf-8", "public, max-age=31536000, immutable"],
    ["/manifest.webmanifest", "application/manifest+json", "no-cache"],
    ["/ikon-192.png", "image/png", "no-cache"],
  ])("menyajikan %s", async (url, tipe, simpan) => {
    await buat();
    const res = await app.inject(url);
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe(tipe);
    expect(res.headers["cache-control"]).toBe(simpan);
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
  });

  it.each([
    "/hp.html",
    "/gambar.svg", // SVG bisa memuat skrip, jadi tidak disajikan
    "/.env",
    "/assets/hp-Ab1.js.map",
    "/assets/../../rahasia.js",
    "/assets/%2e%2e%2f%2e%2e%2frahasia.js",
    "/assets/..%5c..%5crahasia.js",
    "/rahasia.js",
    "/assets/",
    "/",
  ])("tidak menyajikan %s", async (url) => {
    await buat();
    const res = await app.inject(url);
    expect(res.statusCode).toBe(404);
    expect(res.body).not.toContain("RAHASIA");
  });

  it("rute API tidak berubah", async () => {
    await buat();
    expect((await app.inject("/api/info")).statusCode).toBe(200);
    expect((await app.inject("/api/dosen/sesi")).statusCode).toBe(401);
    const asing = await app.inject("/api/tidak-ada");
    expect(asing.statusCode).toBe(404);
    expect(asing.json()).toEqual({ error: "tidak_ditemukan" });
  });

  it("belum di-build: server tetap menyala dan /hp menjelaskan caranya", async () => {
    await buat(join(induk, "tidak-ada"));
    const res = await app.inject("/hp");
    expect(res.statusCode).toBe(503);
    expect(res.headers["content-type"]).toBe("text/plain; charset=utf-8");
    expect(res.body).toContain("npm run build");
    expect((await app.inject("/api/info")).statusCode).toBe(200);
  });

  it("tanpa folderWeb tidak ada rute /hp", async () => {
    app = bangunAplikasi({ repo: buatRepositori(bukaBasisData(":memory:")), konfigurasi });
    expect((await app.inject("/hp")).statusCode).toBe(404);
  });
});
