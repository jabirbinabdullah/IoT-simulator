import { connect } from "node:net";
import type { AddressInfo } from "node:net";
import { Writable } from "node:stream";
import Fastify from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { bukaBasisData } from "./db/basisdata.js";
import { buatRepositori } from "./db/repositori.js";
import { BATAS_BODY, OPSI_LOGGER, bangunAplikasi, kodeGalatKlien } from "./aplikasi.js";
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

// 3.10 temuan T3: galat dari Fastify sendiri harus memakai kode galat proyek (docs/skema-pesan.md §7),
// bukan kode bawaan Fastify yang berbahasa Inggris.
describe("QA 3.10: kode galat untuk body rusak, terlalu besar, dan tipe salah", () => {
  const json = { "content-type": "application/json" };

  it("JSON rusak di /api/join dijawab 400 permintaan_tidak_valid", async () => {
    app = bangunAplikasi({ repo: repoUji(), konfigurasi });
    const res = await app.inject({ method: "POST", url: "/api/join", payload: "{rusak", headers: json });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("permintaan_tidak_valid");
  });

  it("body kosong dengan Content-Type JSON di /api/join dijawab 400 permintaan_tidak_valid", async () => {
    app = bangunAplikasi({ repo: repoUji(), konfigurasi });
    const res = await app.inject({ method: "POST", url: "/api/join", payload: "", headers: json });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("permintaan_tidak_valid");
  });

  it("kode galat apa pun dari Fastify tidak bocor ke klien (tidak berawalan FST_ERR)", async () => {
    app = bangunAplikasi({ repo: repoUji(), konfigurasi });
    const besar = await app.inject({
      method: "POST",
      url: "/api/join",
      payload: JSON.stringify({ a: "x".repeat(BATAS_BODY + 10) }),
      headers: json,
    });
    const tanpaTipe = await app.inject({ method: "POST", url: "/api/join", payload: "{}" });
    expect(besar.statusCode).toBe(413);
    expect(tanpaTipe.statusCode).toBe(415);
    expect(besar.json()).toEqual({ error: "payload_terlalu_besar" });
    expect(tanpaTipe.json()).toEqual({ error: "tipe_tidak_didukung" });
  });
});

describe("QA 3.10: kode galat Fastify lain tidak bocor (jalur dosen dan router)", () => {
  const json = { "content-type": "application/json" };
  const ORIGIN = "http://localhost:3000";
  const kodeError = (res: { json: () => unknown }) => (res.json() as { error: string }).error;

  async function masukDosen(): Promise<string> {
    const res = await app.inject({
      method: "POST",
      url: "/api/dosen/login",
      remoteAddress: "127.0.0.1",
      headers: { ...json, origin: ORIGIN },
      payload: { password: "kata-sandi-dosen-kuat" },
    });
    expect(res.statusCode).toBe(204);
    const c = res.cookies.find((x) => x.name === "dosen");
    return `dosen=${c?.value}`;
  }

  it("login dosen dengan JSON rusak dijawab permintaan_tidak_valid", async () => {
    app = bangunAplikasi({ repo: repoUji(), konfigurasi });
    const res = await app.inject({
      method: "POST", url: "/api/dosen/login", remoteAddress: "127.0.0.1",
      headers: { ...json, origin: ORIGIN }, payload: "{rusak",
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "permintaan_tidak_valid" });
  });

  it("buat sesi dosen dengan JSON rusak, tipe salah, atau terlalu besar memakai kode proyek", async () => {
    app = bangunAplikasi({ repo: repoUji(), konfigurasi });
    const cookie = await masukDosen();
    const h = { ...json, origin: ORIGIN, cookie };
    const rusak = await app.inject({ method: "POST", url: "/api/dosen/sesi", headers: h, payload: "{rusak" });
    const besar = await app.inject({
      method: "POST", url: "/api/dosen/sesi", headers: h,
      payload: JSON.stringify({ title: "x".repeat(BATAS_BODY + 10) }),
    });
    const tanpaTipe = await app.inject({
      method: "POST", url: "/api/dosen/sesi", headers: { origin: ORIGIN, cookie, "content-type": "application/xml" }, payload: "<a/>",
    });
    expect([rusak.statusCode, besar.statusCode, tanpaTipe.statusCode]).toEqual([400, 413, 415]);
    expect(kodeError(rusak)).toBe("permintaan_tidak_valid");
    expect(kodeError(besar)).toBe("payload_terlalu_besar");
    expect(kodeError(tanpaTipe)).toBe("tipe_tidak_didukung");
  });

  it("pagar dosen tetap menang: body besar tanpa Origin atau tanpa login ditolak sebelum body dibaca", async () => {
    app = bangunAplikasi({ repo: repoUji(), konfigurasi });
    const tanpaOrigin = await app.inject({
      method: "POST", url: "/api/dosen/sesi", headers: json, payload: "{rusak",
    });
    const tanpaLogin = await app.inject({
      method: "POST", url: "/api/dosen/sesi", headers: { ...json, origin: ORIGIN }, payload: "{rusak",
    });
    expect(tanpaOrigin.statusCode).toBe(403);
    expect(kodeError(tanpaOrigin)).toBe("origin_ditolak");
    expect(tanpaLogin.statusCode).toBe(401);
    expect(kodeError(tanpaLogin)).toBe("belum_login");
  });

  it("rute dosen tak dikenal dan metode salah memakai kode proyek, tanpa FST_", async () => {
    app = bangunAplikasi({ repo: repoUji(), konfigurasi });
    const cookie = await masukDosen();
    const hasil = [
      await app.inject({ method: "GET", url: "/api/dosen/tidak-ada", headers: { cookie } }),
      await app.inject({ method: "PUT", url: "/api/join", headers: { ...json, origin: ORIGIN }, payload: "{}" }),
      await app.inject({ method: "GET", url: "/api/join/%E0%A4%A" }),
      await app.inject({ method: "GET", url: "/api/dosen/sesi/%zz", headers: { cookie } }),
      await app.inject({ method: "GET", url: "/api/dosen/sesi/" + "a".repeat(500) + "/perangkat", headers: { cookie } }),
    ];
    for (const r of hasil) {
      expect(r.statusCode).toBeGreaterThanOrEqual(400);
      expect(r.body).not.toMatch(/FST_|Bad Request|Unsupported|Payload/);
      expect(kodeError(r)).toMatch(/^[a-z_]+$/);
    }
  });

  it("cookie rusak tidak membuat galat berkode Fastify", async () => {
    app = bangunAplikasi({ repo: repoUji(), konfigurasi });
    const res = await app.inject({
      method: "GET", url: "/api/dosen/sesi", headers: { cookie: "dosen=%E0%A4%A; ; =; dosen" },
    });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: "belum_login" });
  });

  it("galat rute dengan kode proyek sendiri diteruskan, kode FST_ diganti", async () => {
    app = bangunAplikasi({ repo: repoUji(), konfigurasi });
    app.get("/uji-proyek", async () => {
      throw Object.assign(new Error("x"), { statusCode: 409, code: "bentrok_proyek" });
    });
    app.get("/uji-fst", async () => {
      throw Object.assign(new Error("x"), { statusCode: 400, code: "FST_ERR_APA_SAJA" });
    });
    app.get("/uji-tanpa-kode", async () => {
      throw Object.assign(new Error("x"), { statusCode: 418 });
    });
    await app.ready();
    expect(kodeError(await app.inject({ method: "GET", url: "/uji-proyek" }))).toBe("bentrok_proyek");
    expect(kodeError(await app.inject({ method: "GET", url: "/uji-fst" }))).toBe("permintaan_tidak_valid");
    expect(kodeError(await app.inject({ method: "GET", url: "/uji-tanpa-kode" }))).toBe("permintaan_tidak_valid");
  });

  it("K3: kode galat klien membedakan 404, 405, 408, 413, 415, 429 dari 400", () => {
    expect(kodeGalatKlien(400)).toBe("permintaan_tidak_valid");
    expect(kodeGalatKlien(404)).toBe("tidak_ditemukan");
    expect(kodeGalatKlien(405)).toBe("metode_tidak_didukung");
    expect(kodeGalatKlien(408)).toBe("waktu_habis");
    expect(kodeGalatKlien(413)).toBe("payload_terlalu_besar");
    expect(kodeGalatKlien(415)).toBe("tipe_tidak_didukung");
    expect(kodeGalatKlien(429)).toBe("terlalu_sering");
    expect(kodeGalatKlien(418)).toBe("permintaan_tidak_valid");
  });
});
