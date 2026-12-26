import cookie from "@fastify/cookie";
import Fastify, { type FastifyInstance, type FastifyServerOptions } from "fastify";
import net from "node:net";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { bangunAplikasi } from "../aplikasi.js";
import { bukaBasisData } from "../db/basisdata.js";
import { buatRepositori } from "../db/repositori.js";
import { bacaKonfigurasi } from "../konfigurasi.js";
import { StatusJoin } from "../status-join.js";
import { DaftarTokenMonitor } from "../keamanan/token-monitor.js";
import { menujuDosen, pagarRuteDosen, pathDirapikan, ruteDosen, tafsiranPath } from "./dosen.js";

const SANDI = "kata-sandi-dosen-kuat";
const ORIGIN = "http://localhost:3000";

// Tes pertama memuat modul asli (SQLite) dan bisa lambat di mesin yang sibuk.
vi.setConfig({ testTimeout: 30_000 });

const apps: FastifyInstance[] = [];
afterEach(async () => {
  while (apps.length) await apps.pop()!.close();
});

function appNyata(): FastifyInstance {
  const app = bangunAplikasi({
    repo: buatRepositori(bukaBasisData(":memory:")),
    konfigurasi: bacaKonfigurasi({ TEACHER_PASSWORD: SANDI, PUBLIC_URL: "https://kelas-uji.trycloudflare.com" }),
    jam: () => 1_764_480_000_000,
  });
  apps.push(app);
  return app;
}

/** App mini seperti aplikasi.ts, tetapi opsi router bisa diatur dan ada kait sebelum pagar. */
function appMini(opsi: FastifyServerOptions = {}, sebelumPagar?: (a: FastifyInstance) => void) {
  const app = Fastify(opsi);
  apps.push(app);
  sebelumPagar?.(app);
  pagarRuteDosen(app);
  void app.register(cookie);
  ruteDosen(app, {
    repo: buatRepositori(bukaBasisData(":memory:")),
    kataSandi: SANDI,
    urlPublik: null,
    port: 3000,
    proxy: "cloudflare",
    jam: () => 1_764_480_000_000,
    statusJoin: new StatusJoin(),
    mqtt: { keluarkanPerangkat: () => {}, mulaiTantangan: () => ({ ok: false, alasan: "tantangan_berjalan" }), batalTantangan: () => false, kirimPerintah: () => 0, kirimNamaDiganti: () => {}, lupakanVirtual: () => {}, ingest: { ambilKeadaan: () => undefined } },
    tokenMonitor: new DaftarTokenMonitor(),
    siaranSesiBerakhir: () => {},
  });
  return app;
}

const SALAH = { error: "tidak_ditemukan" };

describe("pathDirapikan dan menujuDosen", () => {
  const kasus: Array<[string, string, boolean]> = [
    ["/api/dosen/sesi", "/api/dosen/sesi", true],
    ["/API/Dosen", "/api/dosen", true],
    ["//api//dosen/x", "/api/dosen/x", true],
    ["/api/%64osen/x", "/api/dosen/x", true],
    ["/api/x/../dosen", "/api/dosen", true],
    ["/api/./dosen", "/api/dosen", true],
    ["/api/dosen?x=1", "/api/dosen", true],
    ["/api/dosen%3Fa", "/api/dosen_a", true],
    ["%E0%A4%A", "/%e0%a4%a", false],
    ["/api/info", "/api/info", false],
    ["/api/join", "/api/join", false],
    ["/", "/", false],
    ["/api/dose", "/api/dose", false],
    ["/apidosen", "/apidosen", false],
  ];

  it.each(kasus)("alamat %j dirapikan menjadi %j (menuju dosen: %s)", (masuk, hasil, dosen) => {
    expect(pathDirapikan(masuk)).toBe(hasil);
    expect(menujuDosen(masuk)).toBe(dosen);
  });

  it("tidak pernah melempar galat untuk masukan aneh atau acak (seed tetap)", () => {
    let s = 12345;
    const acak = () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
    const huruf = ["/", "%", "?", "#", ".", "a", "d", "o", "s", "e", "n", "%E0", "%zz", "..", "\\", "\u0000", "é"];
    for (let i = 0; i < 2000; i++) {
      let u = "";
      const n = Math.floor(acak() * 14);
      for (let j = 0; j < n; j++) u += huruf[Math.floor(acak() * huruf.length)];
      expect(() => menujuDosen(u)).not.toThrow();
    }
    for (const u of ["", "%", "http://", "/api/dosen/%", "//", "///..//..", "\ud800"]) {
      expect(() => pathDirapikan(u)).not.toThrow();
    }
  });
});

describe("R1: rute lain tidak boleh melayani /api/dosen* di aplikasi nyata", () => {
  it("rute parametrik /api/:x/rahasia tidak melayani /api/dosen/rahasia, tetapi melayani path lain", async () => {
    const app = appNyata();
    app.get("/api/:x/rahasia", async () => ({ rahasia: true }));
    const dosen = await app.inject({ method: "GET", url: "/api/dosen/rahasia" });
    expect(dosen.statusCode).toBe(404);
    expect(dosen.json()).toEqual(SALAH);
    const lain = await app.inject({ method: "GET", url: "/api/lain/rahasia" });
    expect(lain.statusCode).toBe(200);
  });

  it("rute wildcard /* tidak melayani /api/dosen/rahasia, tetapi melayani /halaman", async () => {
    const app = appNyata();
    app.get("/*", async () => ({ ok: true }));
    const dosen = await app.inject({ method: "GET", url: "/api/dosen/rahasia" });
    expect(dosen.statusCode).toBe(404);
    expect(dosen.json()).toEqual(SALAH);
    expect((await app.inject({ method: "GET", url: "/halaman" })).statusCode).toBe(200);
  });

  it("rute parametrik berpola regex tidak melayani /api/dosen/rahasia", async () => {
    const app = appNyata();
    app.get("/api/:x(^[a-z]+$)/rahasia", async () => ({ rahasia: true }));
    const dosen = await app.inject({ method: "GET", url: "/api/dosen/rahasia" });
    expect(dosen.statusCode).toBe(404);
    expect(dosen.json()).toEqual(SALAH);
    expect((await app.inject({ method: "GET", url: "/api/lain/rahasia" })).statusCode).toBe(200);
  });

  it("rute di plugin lain juga tidak boleh melayani /api/dosen/rahasia", async () => {
    const app = appNyata();
    void app.register(async (sub) => {
      sub.get("/api/:x/rahasia", async () => ({ rahasia: true }));
    });
    const dosen = await app.inject({ method: "GET", url: "/api/dosen/rahasia" });
    expect(dosen.statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: "/api/lain/rahasia" })).statusCode).toBe(200);
  });

  it("rute dosen asli tetap bekerja: login 204, sesi 401 tanpa cookie, 200 dengan cookie", async () => {
    const app = appNyata();
    const login = await app.inject({
      method: "POST",
      url: "/api/dosen/login",
      remoteAddress: "127.0.0.1",
      headers: { origin: ORIGIN },
      payload: { password: SANDI },
    });
    expect(login.statusCode).toBe(204);
    const c = login.cookies.find((x) => x.name === "dosen")!;
    expect((await app.inject({ method: "GET", url: "/api/dosen/sesi" })).statusCode).toBe(401);
    const ok = await app.inject({ method: "GET", url: "/api/dosen/sesi", headers: { cookie: `dosen=${c.value}` } });
    expect(ok.statusCode).toBe(200);
  });
});

describe("R1: opsi router longgar", () => {
  const longgar = { caseSensitive: false, ignoreDuplicateSlashes: true, ignoreTrailingSlash: true };

  it("rute non-dosen tidak melayani varian huruf besar dan garis miring ganda", async () => {
    const app = appMini(longgar);
    app.get("/api/:x/rahasia", async () => ({ rahasia: true }));
    for (const url of ["/API/DOSEN/rahasia", "/api//dosen/rahasia", "/Api/Dosen/rahasia/"]) {
      const res = await app.inject({ method: "GET", url });
      expect(res.statusCode, url).toBe(404);
      expect(res.json(), url).toEqual(SALAH);
    }
    expect((await app.inject({ method: "GET", url: "/api/lain/rahasia" })).statusCode).toBe(200);
  });

  it("rute dosen asli lewat varian huruf besar tetap dijaga (401 tanpa cookie)", async () => {
    const app = appMini(longgar);
    for (const url of ["/API/DOSEN/sesi", "/api//dosen/sesi", "/api/dosen/sesi/"]) {
      const res = await app.inject({ method: "GET", url });
      expect(res.statusCode, url).toBe(401);
      expect(res.json(), url).toEqual({ error: "belum_login" });
    }
  });
});

describe("R1: rute yang terdaftar sebelum pagar", () => {
  it("rute /api/dosen/bocor yang didaftarkan sebelum pagarRuteDosen dijawab 404", async () => {
    const app = appMini({}, (a) => a.get("/api/dosen/bocor", async () => ({ bocor: true })));
    const res = await app.inject({ method: "GET", url: "/api/dosen/bocor" });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual(SALAH);
  });
});

describe("R2: ruteDosen wajib didahului pagar", () => {
  it("ruteDosen pada aplikasi tanpa pagarRuteDosen melempar galat yang menyebut pagarRuteDosen", () => {
    const app = Fastify();
    apps.push(app);
    expect(() =>
      ruteDosen(app, {
        repo: buatRepositori(bukaBasisData(":memory:")),
        kataSandi: SANDI,
        urlPublik: null,
        port: 3000,
        proxy: "cloudflare",
        jam: () => 0,
        statusJoin: new StatusJoin(),
        mqtt: { keluarkanPerangkat: () => {}, mulaiTantangan: () => ({ ok: false, alasan: "tantangan_berjalan" }), batalTantangan: () => false, kirimPerintah: () => 0, kirimNamaDiganti: () => {}, lupakanVirtual: () => {}, ingest: { ambilKeadaan: () => undefined } },
        tokenMonitor: new DaftarTokenMonitor(),
        siaranSesiBerakhir: () => {},
      }),
    ).toThrow(/pagarRuteDosen/);
  });

  it("rute yang terdaftar langsung dengan alamat /api/dosen* ditolak saat dirakit", async () => {
    const app = appMini();
    expect(() => app.get("/api/dosen/baru", async () => "x")).toThrow(/plugin dosen/);
  });
});

describe("Penanda rute dosen tidak bisa ditiru", () => {
  it("rute non-dosen dengan config { ruteDosen: true } tetap dijawab 404 untuk /api/dosen*", async () => {
    const app = appNyata();
    app.get("/api/:x/rahasia", { config: { ruteDosen: true } }, async () => ({ rahasia: true }));
    const res = await app.inject({ method: "GET", url: "/api/dosen/rahasia" });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual(SALAH);
  });
});

describe("Opsi router bawaan dibekukan", () => {
  // PERHATIAN: mengubah opsi router (caseSensitive, ignoreTrailingSlash, ignoreDuplicateSlashes)
  // mengubah cara alamat dicocokkan dengan pagar dosen. Perubahan ini WAJIB lewat review keamanan.
  it("bangunAplikasi memakai opsi router bawaan yang ketat", () => {
    const awal = appNyata().initialConfig as Record<string, unknown>;
    expect(awal.caseSensitive).toBe(true);
    expect(awal.ignoreTrailingSlash).toBe(false);
    expect(awal.ignoreDuplicateSlashes).toBe(false);
  });

  it("varian huruf besar dan garis miring ganda tidak sampai ke rute dosen (404)", async () => {
    const app = appNyata();
    for (const url of ["/API/dosen/sesi", "/api//dosen/sesi", "/api/dosen/sesi/"]) {
      const res = await app.inject({ method: "GET", url });
      expect(res.statusCode, url).toBe(404);
    }
  });
});

describe("tafsiranPath: URL absolut dan titik-segmen (S1, S2)", () => {
  const kasus: Array<[string, boolean]> = [
    ["http://h/api/dosen/x", true],
    ["https://h/api/dosen/x", true],
    ["HTTP://H/API/DOSEN", true],
    ["http://h/api/info", false],
    ["/api/dosen/../x", true],
    ["/api/dosen/%2e%2e/x", true],
    ["/api/x/../dosen", true],
    ["/api/info", false],
    ["/api/join", false],
  ];

  it.each(kasus)("alamat %j menuju dosen: %s", (url, dosen) => {
    expect(menujuDosen(url)).toBe(dosen);
  });

  it("URL absolut ditafsirkan tanpa skema dan host pada tafsiran pertama", () => {
    expect(tafsiranPath("http://h/api/dosen/x")[0]).toBe("/api/dosen/x");
    expect(tafsiranPath("HTTP://H/API/DOSEN")[0]).toBe("/api/dosen");
  });

  it("titik-segmen tidak diselesaikan pada tafsiran pertama, tetapi diselesaikan pada tafsiran lain", () => {
    const t = tafsiranPath("/api/dosen/../x");
    expect(t).toHaveLength(5);
    expect(t[0]).toBe("/api/dosen/../x");
    expect(t[2]).toBe("/api/x");
  });

  it("garis miring terbalik dibaca sebagai garis miring biasa", () => {
    expect(tafsiranPath("/\\api/dosen/x")).toContain("/api/dosen/x");
    expect(tafsiranPath("/api\\dosen/x")[1]).toBe("/api/dosen/x");
  });

  it.each([
    ["/\\api/dosen/x", true],
    ["/api\\dosen/x", true],
    ["\\api\\dosen", true],
    ["/api/info", false],
    ["/halaman\\x", false],
  ])("alamat dengan garis miring terbalik %j menuju dosen: %s", (url, dosen) => {
    expect(menujuDosen(url)).toBe(dosen);
  });

  it("tidak pernah melempar galat untuk masukan acak (seed tetap)", () => {
    let s = 987654;
    const acak = () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
    const potong = ["http://", "https://", "HTTP://h", "x://", "/", "%", "%2e", "%zz", "?", "#", "..", ".", "api", "dosen", "\\", "\u0000", "é", ":"];
    for (let i = 0; i < 2000; i++) {
      let u = "";
      const n = Math.floor(acak() * 12);
      for (let j = 0; j < n; j++) u += potong[Math.floor(acak() * potong.length)];
      expect(() => tafsiranPath(u), JSON.stringify(u)).not.toThrow();
    }
  });
});

describe("HTTP lewat soket TCP mentah: pagar dosen tahan URL aneh", () => {
  let app: FastifyInstance;
  let port = 0;

  beforeAll(async () => {
    app = bangunAplikasi({
      repo: buatRepositori(bukaBasisData(":memory:")),
      konfigurasi: bacaKonfigurasi({ TEACHER_PASSWORD: SANDI, PUBLIC_URL: "https://kelas-uji.trycloudflare.com" }),
      jam: () => 1_764_480_000_000,
    });
    app.get("/api/:x/rahasia", async () => ({ rute: "nakal-x-rahasia" }));
    app.get("/api/:x/:y/:z", async () => ({ rute: "nakal-xyz" }));
    app.get("/*", async () => ({ rute: "nakal-wildcard" }));
    await app.listen({ port: 0, host: "127.0.0.1" });
    port = (app.server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    await app.close();
  });

  /** Kirim baris permintaan persis apa adanya; kembalikan kode status dan isi JSON. */
  function kirim(baris: string): Promise<{ status: number; body: unknown }> {
    return new Promise((selesai, gagal) => {
      const soket = net.connect(port, "127.0.0.1");
      const potongan: Buffer[] = [];
      soket.on("connect", () => soket.write(`GET ${baris} HTTP/1.1\r\nHost: h\r\nConnection: close\r\n\r\n`));
      soket.on("data", (d: Buffer) => potongan.push(d));
      soket.on("error", gagal);
      soket.on("end", () => {
        const mentah = Buffer.concat(potongan).toString("utf8");
        const status = Number(/^HTTP\/1\.1 (\d{3})/.exec(mentah)?.[1]);
        const isi = mentah.split("\r\n\r\n").slice(1).join("\r\n\r\n");
        let body: unknown = isi;
        try {
          body = JSON.parse(isi);
        } catch {
          // bukan JSON (mis. kosong atau berpotongan chunk): kembalikan teks
        }
        selesai({ status, body });
      });
    });
  }

  it.each([
    "http://h/api/dosen/rahasia",
    "https://h/api/dosen/rahasia",
    "/api/dosen/../rahasia",
    "/api/dosen/%2e%2e/x",
    "/\\api/dosen/rahasia",
    "/api\\dosen/x",
  ])("baris permintaan %j dijawab 404 tidak_ditemukan", async (baris) => {
    const res = await kirim(baris);
    expect(res.status).toBe(404);
    expect(res.body).toEqual(SALAH);
  });

  it("kontrol: /api/lain/rahasia dilayani rute biasa (200)", async () => {
    const res = await kirim("/api/lain/rahasia");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ rute: "nakal-x-rahasia" });
  });

  it("kontrol: /halaman dilayani rute wildcard (200)", async () => {
    expect((await kirim("/halaman")).status).toBe(200);
  });

  it("kontrol: URL absolut ke rute dosen asli tanpa cookie dijawab 401 belum_login", async () => {
    const res = await kirim("http://h/api/dosen/sesi");
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: "belum_login" });
  });

  it("kontrol: /api/info tetap 200", async () => {
    expect((await kirim("/api/info")).status).toBe(200);
  });
});
