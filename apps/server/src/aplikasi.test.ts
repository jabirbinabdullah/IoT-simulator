import { connect } from "node:net";
import type { AddressInfo } from "node:net";
import { Writable } from "node:stream";
import Fastify from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { bukaBasisData } from "./db/basisdata.js";
import { buatRepositori } from "./db/repositori.js";
import { BATAS_BODY, OPSI_LOGGER, bangunAplikasi } from "./aplikasi.js";
import { bacaKonfigurasi } from "./konfigurasi.js";

/** Database kosong di memori untuk tiap aplikasi uji (ditambahkan di tugas 3.1). */
const repoUji = () => buatRepositori(bukaBasisData(":memory:"));

const konfigurasi = bacaKonfigurasi({ TEACHER_PASSWORD: "kata-sandi-dosen-kuat" });

let app: FastifyInstance;
afterEach(async () => {
  await app?.close();
});

function alirTulis(): { stream: Writable; ambil: () => string } {
  let keluaran = "";
  const stream = new Writable({
    write(potongan, _enc, selesai) {
      keluaran += potongan.toString();
      selesai();
    },
  });
  return { stream, ambil: () => keluaran };
}

describe("bangunAplikasi - 404 dan galat", () => {
  it("rute tak dikenal menjawab 404 dengan JSON seragam", async () => {
    app = bangunAplikasi({ repo: repoUji(), konfigurasi });
    const res = await app.inject({ method: "GET", url: "/tidak/ada" });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: "tidak_ditemukan" });
  });

  it("galat 5xx tidak membocorkan detail internal", async () => {
    app = bangunAplikasi({ repo: repoUji(), konfigurasi });
    app.get("/rusak", async () => {
      throw new Error("kunci rahasia db di /etc/sandi");
    });
    await app.ready();
    const res = await app.inject({ method: "GET", url: "/rusak" });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: "kesalahan_server" });
    expect(res.body).not.toContain("rahasia");
  });

  it("galat berstatus 503 juga disamarkan menjadi kesalahan_server", async () => {
    app = bangunAplikasi({ repo: repoUji(), konfigurasi });
    app.get("/sibuk", async () => {
      throw Object.assign(new Error("detail internal"), { statusCode: 503 });
    });
    await app.ready();
    const res = await app.inject({ method: "GET", url: "/sibuk" });
    expect(res.json()).toEqual({ error: "kesalahan_server" });
    expect(res.body).not.toContain("detail internal");
  });

  it("galat 4xx dari rute diteruskan dengan kode status aslinya", async () => {
    app = bangunAplikasi({ repo: repoUji(), konfigurasi });
    app.get("/ditolak", async () => {
      throw Object.assign(new Error("x"), { statusCode: 403, code: "dilarang" });
    });
    await app.ready();
    const res = await app.inject({ method: "GET", url: "/ditolak" });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: "dilarang" });
  });
});

describe("bangunAplikasi - URL rusak tidak digemakan", () => {
  const urlRusak = ["/api/%64osen/%zz/x", "/api/info/%zz", "/%E0%A4%A"];
  const potongan = ["%zz", "%E0%A4%A", "%64osen", "FST_ERR", "Malformed", "URL"];

  function periksaTertolak(body: string): void {
    expect(JSON.parse(body)).toEqual({ error: "permintaan_tidak_valid" });
    expect(body).toBe('{"error":"permintaan_tidak_valid"}');
    for (const p of potongan) expect(body).not.toContain(p);
  }

  for (const metode of ["GET", "POST"] as const) {
    for (const url of urlRusak) {
      it(`${metode} ${url} dijawab 400 tanpa menggemakan URL`, async () => {
        app = bangunAplikasi({ repo: repoUji(), konfigurasi });
        const res = await app.inject({ method: metode, url });
        expect(res.statusCode).toBe(400);
        periksaTertolak(res.body);
      });
    }
  }

  it("kontrol: /api/info tetap 200", async () => {
    app = bangunAplikasi({ repo: repoUji(), konfigurasi });
    const res = await app.inject({ method: "GET", url: "/api/info" });
    expect(res.statusCode).toBe(200);
  });

  it("kontrol: rute tak dikenal tetap 404 tidak_ditemukan", async () => {
    app = bangunAplikasi({ repo: repoUji(), konfigurasi });
    const res = await app.inject({ method: "GET", url: "/api/tidak-ada" });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: "tidak_ditemukan" });
  });

  it("lewat soket TCP mentah, baris GET dengan %zz dijawab 400 tanpa gema URL", async () => {
    app = bangunAplikasi({ repo: repoUji(), konfigurasi });
    await app.listen({ port: 0, host: "127.0.0.1" });
    const port = (app.server.address() as AddressInfo).port;
    const jawaban = await new Promise<string>((selesai, gagal) => {
      let data = "";
      const soket = connect(port, "127.0.0.1", () => {
        soket.write("GET /api/%zz HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n");
      });
      soket.on("data", (d) => (data += d.toString()));
      soket.on("end", () => selesai(data));
      soket.on("error", gagal);
    });
    expect(jawaban.startsWith("HTTP/1.1 400")).toBe(true);
    expect(jawaban).toContain('{"error":"permintaan_tidak_valid"}');
    expect(jawaban).not.toContain("%zz");
    expect(jawaban).not.toContain("FST_ERR");
  });
});

describe("bangunAplikasi - galat router lain (parameter panjang, constraint)", () => {
  it("parameter path terlalu panjang dijawab 414 tanpa gema isinya", async () => {
    app = bangunAplikasi({ repo: repoUji(), konfigurasi });
    app.get("/uji/:x", async () => ({ ok: true }));
    const res = await app.inject({ method: "GET", url: "/uji/" + "a".repeat(150) });
    expect(res.statusCode).toBe(414);
    expect(res.body).toBe('{"error":"permintaan_tidak_valid"}');
    expect(res.body).not.toContain("aaaa");
  });

  it("kontrol: parameter path pendek tetap dilayani 200", async () => {
    app = bangunAplikasi({ repo: repoUji(), konfigurasi });
    app.get("/uji/:x", async () => ({ ok: true }));
    const res = await app.inject({ method: "GET", url: "/uji/abc" });
    expect(res.statusCode).toBe(200);
  });

  it("galat constraint async dijawab 500 kesalahan_server tanpa membocorkan pesan galat", async () => {
    app = bangunAplikasi({ repo: repoUji(), konfigurasi });
    // Tipe bawaan Fastify belum mengenal bentuk async (3 argumen) deriveConstraint, jadi di-cast.
    type Strategi = Parameters<typeof app.addConstraintStrategy>[0];
    app.addConstraintStrategy({
      name: "uji",
      mustMatchWhenDerived: true,
      storage() {
        const peta = new Map<string, unknown>();
        return {
          get: (k: string) => peta.get(k) ?? null,
          set: (k: string, v: unknown) => void peta.set(k, v),
        };
      },
      deriveConstraint(_req: unknown, _ctx: unknown, done: (e: Error | null, v?: string) => void) {
        done(new Error("pesan-rahasia-internal"));
      },
    } as unknown as Strategi);
    app.get("/c", { constraints: { uji: "a" } }, async () => ({ ok: true }));
    const res = await app.inject({ method: "GET", url: "/c" });
    expect(res.statusCode).toBe(500);
    expect(res.body).toBe('{"error":"kesalahan_server"}');
    expect(res.body).not.toContain("rahasia");
  });
});

describe("bangunAplikasi - batas body", () => {
  const json = { "content-type": "application/json" };

  it("BATAS_BODY bernilai 4 KB", () => expect(BATAS_BODY).toBe(4096));

  it("body tepat di batas diterima", async () => {
    app = bangunAplikasi({ repo: repoUji(), konfigurasi });
    app.post("/uji", async () => ({ ok: true }));
    await app.ready();
    const isi = JSON.stringify({ a: "x".repeat(BATAS_BODY - 8) });
    expect(isi.length).toBe(BATAS_BODY);
    const res = await app.inject({ method: "POST", url: "/uji", payload: isi, headers: json });
    expect(res.statusCode).toBe(200);
  });

  it("body lebih dari 4 KB ditolak dengan 413", async () => {
    app = bangunAplikasi({ repo: repoUji(), konfigurasi });
    app.post("/uji", async () => ({ ok: true }));
    await app.ready();
    const isi = JSON.stringify({ a: "x".repeat(BATAS_BODY + 10) });
    const res = await app.inject({ method: "POST", url: "/uji", payload: isi, headers: json });
    expect(res.statusCode).toBe(413);
    expect(res.json()).toHaveProperty("error");
  });

  it("JSON rusak ditolak dengan 400, bukan 500", async () => {
    app = bangunAplikasi({ repo: repoUji(), konfigurasi });
    app.post("/uji", async () => ({ ok: true }));
    await app.ready();
    const res = await app.inject({ method: "POST", url: "/uji", payload: "{rusak", headers: json });
    expect(res.statusCode).toBe(400);
  });
});

describe("OPSI_LOGGER - sensor rahasia", () => {
  async function jalankanDenganLog(logPada: (log: FastifyInstance["log"]) => void): Promise<string> {
    const { stream, ambil } = alirTulis();
    const f = Fastify({ logger: { ...OPSI_LOGGER, stream } });
    f.get("/", async (req) => {
      logPada(req.log);
      return { ok: true };
    });
    await f.ready();
    await f.inject({ method: "GET", url: "/" });
    await f.close();
    return ambil();
  }

  it("token, password, dan cookie di objek log disensor", async () => {
    const log = await jalankanDenganLog((l) =>
      l.info({ data: { token: "TOKEN-RAHASIA-1", password: "SANDI-RAHASIA-2", cookie: "COOKIE-RAHASIA-3" } }, "uji"),
    );
    expect(log).toContain("uji");
    expect(log).not.toContain("TOKEN-RAHASIA-1");
    expect(log).not.toContain("SANDI-RAHASIA-2");
    expect(log).not.toContain("COOKIE-RAHASIA-3");
    expect(log).toContain("[disembunyikan]");
  });

  it("header cookie dan authorization pada req disensor", async () => {
    const log = await jalankanDenganLog((l) =>
      l.info({ req: { headers: { cookie: "sesi=COOKIE-XYZ", authorization: "Bearer AUTH-XYZ" } } }, "uji header"),
    );
    expect(log).toContain("uji header");
    expect(log).not.toContain("COOKIE-XYZ");
    expect(log).not.toContain("AUTH-XYZ");
  });

  it("header set-cookie pada res disensor", async () => {
    const log = await jalankanDenganLog((l) =>
      l.info({ res: { headers: { "set-cookie": "sid=SETCOOKIE-XYZ" } } }, "uji set-cookie"),
    );
    expect(log).toContain("uji set-cookie");
    expect(log).not.toContain("SETCOOKIE-XYZ");
  });

  it("bangunAplikasi dengan logger tidak mencatat kata sandi atau token permintaan", async () => {
    const { stream, ambil } = alirTulis();
    app = bangunAplikasi({ repo: repoUji(), konfigurasi, logger: { ...OPSI_LOGGER, stream } });
    await app.inject({ method: "GET", url: "/api/info", headers: { authorization: "Bearer TOKEN-ABC" } });
    expect(ambil()).not.toContain("kata-sandi-dosen-kuat");
    expect(ambil()).not.toContain("TOKEN-ABC");
  });

  it("galat 5xx tercatat di log tanpa bocor ke klien", async () => {
    const { stream, ambil } = alirTulis();
    app = bangunAplikasi({ repo: repoUji(), konfigurasi, logger: { ...OPSI_LOGGER, stream } });
    app.get("/rusak", async () => {
      throw new Error("detail-internal-123");
    });
    await app.ready();
    const res = await app.inject({ method: "GET", url: "/rusak" });
    expect(res.body).not.toContain("detail-internal-123");
    expect(ambil()).toContain("galat server");
  });
});
