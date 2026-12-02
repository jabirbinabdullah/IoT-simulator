import { Writable } from "node:stream";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { kodeJoin, skemaSesiDosen } from "@iot/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OPSI_LOGGER, bangunAplikasi } from "../aplikasi.js";
import { bukaBasisData } from "../db/basisdata.js";
import { buatRepositori } from "../db/repositori.js";
import { LAMA_LOGIN_MS } from "../keamanan/login-dosen.js";
import { bacaKonfigurasi } from "../konfigurasi.js";
import { StatusJoin } from "../status-join.js";

const SANDI = "kata-sandi-dosen-kuat";
const URL_TUNNEL = "https://kelas-uji.trycloudflare.com";
const ORIGIN_LOKAL = "http://localhost:3000";
const AWAL = 1_764_480_000_000;

let app: FastifyInstance;
afterEach(async () => {
  await app?.close();
});

interface Opsi {
  env?: Record<string, string>;
  logger?: Parameters<typeof bangunAplikasi>[0]["logger"];
}

/** Aplikasi uji: DB di memori, jam palsu, siaran palsu, status join yang bisa diintip. */
function siapkan(opsi: Opsi = {}) {
  const jam = { t: AWAL };
  const repo = buatRepositori(bukaBasisData(":memory:"));
  const statusJoin = new StatusJoin();
  const siaran = vi.fn<(id: string) => void>();
  const konfigurasi = bacaKonfigurasi({
    TEACHER_PASSWORD: SANDI,
    PUBLIC_URL: URL_TUNNEL,
    ...opsi.env,
  });
  app = bangunAplikasi({
    repo,
    konfigurasi,
    jam: () => jam.t,
    statusJoin,
    siaranSesiBerakhir: siaran,
    logger: opsi.logger,
  });
  return { jam, repo, statusJoin, siaran };
}

interface OpsiLogin {
  sandi?: string;
  /** IP asli klien lewat tunnel; kosong = dari laptop dosen sendiri */
  ip?: string;
  origin?: string | null;
  payload?: unknown;
}

function masuk(o: OpsiLogin = {}): Promise<LightMyRequestResponse> {
  const headers: Record<string, string> = {};
  if (o.origin !== null) headers.origin = o.origin ?? ORIGIN_LOKAL;
  if (o.ip) headers["cf-connecting-ip"] = o.ip;
  return app.inject({
    method: "POST",
    url: "/api/dosen/login",
    remoteAddress: "127.0.0.1",
    headers,
    payload: o.payload ?? { password: o.sandi ?? SANDI },
  });
}

function ambilCookie(res: LightMyRequestResponse): string {
  const c = res.cookies.find((x) => x.name === "dosen");
  if (!c) throw new Error("cookie dosen tidak ada");
  return `dosen=${c.value}`;
}

async function loginBerhasil(): Promise<string> {
  const res = await masuk();
  expect(res.statusCode).toBe(204);
  return ambilCookie(res);
}

function minta(
  cookie: string | null,
  method: "GET" | "POST" | "DELETE",
  url: string,
  opsi: { payload?: unknown; origin?: string | null } = {},
) {
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = cookie;
  if (opsi.origin !== null && method !== "GET") headers.origin = opsi.origin ?? ORIGIN_LOKAL;
  if (opsi.origin) headers.origin = opsi.origin;
  return app.inject({ method, url, headers, payload: opsi.payload as object | undefined });
}

const buatSesi = (cookie: string, title = "IoT - Pertemuan 5") =>
  minta(cookie, "POST", "/api/dosen/sesi", { payload: { title } });

/** Ember global: tiap percobaan dari IP yang berbeda supaya batas per IP tidak ikut menolak. */
const ipKe = (n: number) => `203.0.113.${n}`;

// ---------------------------------------------------------------------------

describe("Origin pada /api/dosen", () => {
  it("POST tanpa header Origin ditolak 403", async () => {
    siapkan();
    const res = await masuk({ origin: null });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: "origin_ditolak" });
  });

  it("POST dengan Origin milik situs lain ditolak 403", async () => {
    siapkan();
    const res = await masuk({ origin: "https://situs-jahat.example" });
    expect(res.statusCode).toBe(403);
  });

  it("Origin berupa teks 'null' ditolak", async () => {
    siapkan();
    expect((await masuk({ origin: "null" })).statusCode).toBe(403);
  });

  it("Origin localhost dengan port lain ditolak", async () => {
    siapkan();
    expect((await masuk({ origin: "http://localhost:4000" })).statusCode).toBe(403);
  });

  it("Origin laptop dosen (localhost, 127.0.0.1) diterima", async () => {
    siapkan();
    expect((await masuk({ origin: "http://localhost:3000" })).statusCode).toBe(204);
    expect((await masuk({ origin: "http://127.0.0.1:3000" })).statusCode).toBe(204);
  });

  it("Origin tunnel dari PUBLIC_URL diterima", async () => {
    siapkan();
    expect((await masuk({ origin: URL_TUNNEL, ip: "198.51.100.7" })).statusCode).toBe(204);
  });

  it("Origin tunnel ditolak bila PUBLIC_URL tidak diatur", async () => {
    siapkan({ env: { PUBLIC_URL: "" } });
    expect((await masuk({ origin: URL_TUNNEL })).statusCode).toBe(403);
  });

  it("DELETE tanpa Origin atau dengan Origin salah ditolak 403, data tidak berubah", async () => {
    const { repo } = siapkan();
    const cookie = await loginBerhasil();
    const id = (await buatSesi(cookie)).json().id as string;
    expect((await minta(cookie, "DELETE", `/api/dosen/sesi/${id}`, { origin: null })).statusCode).toBe(403);
    expect(
      (await minta(cookie, "DELETE", `/api/dosen/sesi/${id}`, { origin: "https://situs-jahat.example" })).statusCode,
    ).toBe(403);
    expect(repo.ambilSesi(id)).toBeDefined();
  });

  it("POST buat sesi tanpa Origin ditolak 403 walau sudah login", async () => {
    const { repo } = siapkan();
    const cookie = await loginBerhasil();
    const res = await minta(cookie, "POST", "/api/dosen/sesi", { payload: { title: "X" }, origin: null });
    expect(res.statusCode).toBe(403);
    expect(repo.daftarSesi()).toHaveLength(0);
  });

  it("DELETE dengan Origin tunnel diterima", async () => {
    siapkan();
    const cookie = await loginBerhasil();
    const id = (await buatSesi(cookie)).json().id as string;
    const res = await minta(cookie, "DELETE", `/api/dosen/sesi/${id}`, { origin: URL_TUNNEL });
    expect(res.statusCode).toBe(204);
  });

  it("GET tanpa Origin boleh (asal sudah login)", async () => {
    siapkan();
    const cookie = await loginBerhasil();
    const res = await minta(cookie, "GET", "/api/dosen/sesi");
    expect(res.statusCode).toBe(200);
  });
});

// ---------------------------------------------------------------------------

describe("Cookie login dosen", () => {
  it("tanpa cookie dijawab 401 untuk semua rute selain login", async () => {
    siapkan();
    expect((await minta(null, "GET", "/api/dosen/sesi")).statusCode).toBe(401);
    expect((await minta(null, "POST", "/api/dosen/sesi", { payload: { title: "X" } })).statusCode).toBe(401);
    expect((await minta(null, "POST", "/api/dosen/logout")).statusCode).toBe(401);
    expect((await minta(null, "DELETE", "/api/dosen/sesi/abcdefgh12")).statusCode).toBe(401);
  });

  it("cookie palsu dijawab 401", async () => {
    siapkan();
    expect((await minta(`dosen=${"a".repeat(64)}`, "GET", "/api/dosen/sesi")).statusCode).toBe(401);
    expect((await minta("dosen=abc", "GET", "/api/dosen/sesi")).statusCode).toBe(401);
    expect((await minta("dosen=", "GET", "/api/dosen/sesi")).statusCode).toBe(401);
  });

  it("cookie kedaluwarsa (8 jam) dijawab 401", async () => {
    const { jam } = siapkan();
    const cookie = await loginBerhasil();
    jam.t += LAMA_LOGIN_MS - 1;
    expect((await minta(cookie, "GET", "/api/dosen/sesi")).statusCode).toBe(200);
    jam.t += 1;
    const res = await minta(cookie, "GET", "/api/dosen/sesi");
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: "belum_login" });
  });

  it("cookie dengan atribut yang benar: HttpOnly, Secure, SameSite=Strict, Path=/api/dosen, Max-Age 28800", async () => {
    siapkan();
    const res = await masuk();
    expect(res.statusCode).toBe(204);
    const c = res.cookies.find((x) => x.name === "dosen");
    expect(c).toBeDefined();
    expect(c?.value).toMatch(/^[0-9a-f]{64}$/);
    expect(c?.httpOnly).toBe(true);
    expect(c?.secure).toBe(true);
    expect(c?.sameSite).toBe("Strict");
    expect(c?.path).toBe("/api/dosen");
    expect(c?.maxAge).toBe(28_800);
    // dicek juga pada header mentah
    const mentah = String(res.headers["set-cookie"]);
    expect(mentah).toContain("HttpOnly");
    expect(mentah).toContain("Secure");
    expect(mentah).toContain("SameSite=Strict");
    expect(mentah).toContain("Path=/api/dosen");
    expect(mentah).toContain("Max-Age=28800");
  });

  it("login berhasil tidak memuat badan jawaban dan tidak membocorkan token di badan", async () => {
    siapkan();
    const res = await masuk();
    expect(res.body).toBe("");
  });

  it("logout membuat cookie tidak berlaku lagi", async () => {
    siapkan();
    const cookie = await loginBerhasil();
    expect((await minta(cookie, "GET", "/api/dosen/sesi")).statusCode).toBe(200);
    const keluar = await minta(cookie, "POST", "/api/dosen/logout");
    expect(keluar.statusCode).toBe(204);
    // peramban diminta menghapus cookie di path yang sama
    const hapus = keluar.cookies.find((x) => x.name === "dosen");
    expect(hapus?.path).toBe("/api/dosen");
    expect((await minta(cookie, "GET", "/api/dosen/sesi")).statusCode).toBe(401);
  });

  it("logout satu perangkat tidak memutus login perangkat lain", async () => {
    siapkan();
    const a = await loginBerhasil();
    const b = await loginBerhasil();
    await minta(a, "POST", "/api/dosen/logout");
    expect((await minta(a, "GET", "/api/dosen/sesi")).statusCode).toBe(401);
    expect((await minta(b, "GET", "/api/dosen/sesi")).statusCode).toBe(200);
  });
});

// ---------------------------------------------------------------------------

describe("Login: kata sandi dan isi permintaan", () => {
  it("kata sandi salah dijawab 401", async () => {
    siapkan();
    const res = await masuk({ sandi: "kata-sandi-salah-sekali" });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: "kata_sandi_salah" });
    expect(res.cookies).toHaveLength(0);
  });

  it("body tidak valid dijawab 400 dengan daftar field, tanpa menggemakan kata sandi", async () => {
    siapkan();
    const panjang = "RAHASIA-PANJANG-".repeat(20); // > 200 karakter
    const res = await masuk({ payload: { password: panjang } });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "permintaan_tidak_valid", fields: ["password"] });
    expect(res.body).not.toContain("RAHASIA-PANJANG");
  });

  it("field tambahan ditolak 400 tanpa menggemakan isinya", async () => {
    siapkan();
    const res = await masuk({ payload: { password: "RAHASIA-ABC-123", tambahan: "ISI-TAMBAHAN" } });
    expect(res.statusCode).toBe(400);
    expect(res.body).not.toContain("RAHASIA-ABC-123");
    expect(res.body).not.toContain("ISI-TAMBAHAN");
  });

  it("kata sandi kosong, bukan teks, atau tidak ada dijawab 400", async () => {
    siapkan();
    expect((await masuk({ payload: { password: "" } })).statusCode).toBe(400);
    expect((await masuk({ payload: { password: 12345 } })).statusCode).toBe(400);
    expect((await masuk({ payload: {} })).statusCode).toBe(400);
  });

  it("badan kosong dijawab 400", async () => {
    siapkan();
    const res = await app.inject({
      method: "POST",
      url: "/api/dosen/login",
      headers: { origin: ORIGIN_LOKAL },
    });
    expect(res.statusCode).toBe(400);
  });
});

// ---------------------------------------------------------------------------

describe("Login: batas per IP lewat tunnel", () => {
  it("percobaan ke-6 dalam semenit dijawab 429 dengan Retry-After", async () => {
    siapkan();
    for (let i = 0; i < 5; i++) {
      expect((await masuk({ sandi: "salah-terus-menerus", ip: ipKe(1) })).statusCode).toBe(401);
    }
    const res = await masuk({ sandi: "salah-terus-menerus", ip: ipKe(1) });
    expect(res.statusCode).toBe(429);
    expect(res.json()).toEqual({ error: "terlalu_sering" });
    const tunggu = Number(res.headers["retry-after"]);
    expect(Number.isInteger(tunggu)).toBe(true);
    expect(tunggu).toBeGreaterThanOrEqual(1);
    expect(tunggu).toBeLessThanOrEqual(60);
  });

  it("setelah kena batas, kata sandi yang benar pun ditolak 429", async () => {
    siapkan();
    for (let i = 0; i < 5; i++) await masuk({ sandi: "salah-terus-menerus", ip: ipKe(1) });
    expect((await masuk({ ip: ipKe(1) })).statusCode).toBe(429);
  });

  it("IP berbeda punya jatah sendiri", async () => {
    siapkan();
    for (let i = 0; i < 5; i++) await masuk({ sandi: "salah-terus-menerus", ip: ipKe(1) });
    expect((await masuk({ sandi: "salah-terus-menerus", ip: ipKe(1) })).statusCode).toBe(429);
    expect((await masuk({ sandi: "salah-terus-menerus", ip: ipKe(2) })).statusCode).toBe(401);
    expect((await masuk({ ip: ipKe(3) })).statusCode).toBe(204);
  });

  it("jatah per IP terisi lagi setelah jam maju", async () => {
    const { jam } = siapkan();
    for (let i = 0; i < 5; i++) await masuk({ sandi: "salah-terus-menerus", ip: ipKe(1) });
    expect((await masuk({ ip: ipKe(1) })).statusCode).toBe(429);
    jam.t += 13_000; // 1 token per 12 detik
    expect((await masuk({ ip: ipKe(1) })).statusCode).toBe(204);
  });

  it("login berhasil lewat tunnel juga menghabiskan jatah per IP", async () => {
    siapkan();
    for (let i = 0; i < 5; i++) expect((await masuk({ ip: ipKe(1) })).statusCode).toBe(204);
    expect((await masuk({ ip: ipKe(1) })).statusCode).toBe(429);
  });
});

describe("Login: ember global untuk login gagal", () => {
  async function habiskanEmberGlobal() {
    for (let i = 1; i <= 20; i++) {
      const res = await masuk({ sandi: "salah-terus-menerus", ip: ipKe(i) });
      expect(res.statusCode).toBe(401);
    }
  }

  it("20 kali gagal dari IP berbeda, lalu IP baru dengan kata sandi benar pun dijawab 429", async () => {
    siapkan();
    await habiskanEmberGlobal();
    const res = await masuk({ ip: ipKe(100) });
    expect(res.statusCode).toBe(429);
    expect(res.headers["retry-after"]).toBeDefined();
    expect(Number(res.headers["retry-after"])).toBeGreaterThanOrEqual(1);
  });

  it("dosen di localhost tetap bisa login saat ember global habis", async () => {
    siapkan();
    await habiskanEmberGlobal();
    expect((await masuk()).statusCode).toBe(204);
  });

  it("login dari localhost bebas dari batas 5 per menit", async () => {
    siapkan();
    for (let i = 0; i < 12; i++) expect((await masuk({ sandi: "salah-terus-menerus" })).statusCode).toBe(401);
    expect((await masuk()).statusCode).toBe(204);
  });

  it("kegagalan dari localhost tidak mengurangi ember global", async () => {
    siapkan();
    for (let i = 0; i < 30; i++) await masuk({ sandi: "salah-terus-menerus" });
    expect((await masuk({ ip: ipKe(1) })).statusCode).toBe(204);
  });

  it("login berhasil tidak mengurangi ember global", async () => {
    siapkan();
    for (let i = 1; i <= 25; i++) expect((await masuk({ ip: ipKe(i) })).statusCode).toBe(204);
    // semua 20 jatah gagal masih utuh
    for (let i = 101; i <= 120; i++) {
      expect((await masuk({ sandi: "salah-terus-menerus", ip: ipKe(i) })).statusCode).toBe(401);
    }
    expect((await masuk({ ip: ipKe(130) })).statusCode).toBe(429);
  });

  it("ember global terisi lagi setelah jam maju (1 token per 30 detik)", async () => {
    const { jam } = siapkan();
    await habiskanEmberGlobal();
    expect((await masuk({ ip: ipKe(100) })).statusCode).toBe(429);
    jam.t += 31_000;
    expect((await masuk({ ip: ipKe(101) })).statusCode).toBe(204);
  });

  it("jam maju 10 menit memulihkan seluruh ember global", async () => {
    const { jam } = siapkan();
    await habiskanEmberGlobal();
    jam.t += 10 * 60_000;
    for (let i = 1; i <= 20; i++) {
      expect((await masuk({ sandi: "salah-terus-menerus", ip: ipKe(i) })).statusCode).toBe(401);
    }
  });

  it("percobaan yang ditolak 429 karena ember global tidak menunggu dibaca isinya (body rusak pun 429)", async () => {
    siapkan();
    await habiskanEmberGlobal();
    const res = await masuk({ ip: ipKe(100), payload: { password: "" } });
    expect(res.statusCode).toBe(429);
  });
});

// ---------------------------------------------------------------------------

describe("CRUD sesi", () => {
  it("membuat sesi: 201, bentuk sesuai skemaSesiDosen, kode lolos kodeJoin", async () => {
    siapkan();
    const cookie = await loginBerhasil();
    const res = await buatSesi(cookie, "IoT - Pertemuan 5");
    expect(res.statusCode).toBe(201);
    const sesi = res.json();
    expect(skemaSesiDosen.safeParse(sesi).success).toBe(true);
    expect(kodeJoin.safeParse(sesi.code).success).toBe(true);
    expect(sesi).toMatchObject({
      title: "IoT - Pertemuan 5",
      status: "aktif",
      created_at: AWAL,
      ended_at: null,
      join_locked: false,
    });
  });

  it("membuat sesi kedua saat masih ada sesi aktif dijawab 409", async () => {
    const { repo } = siapkan();
    const cookie = await loginBerhasil();
    expect((await buatSesi(cookie)).statusCode).toBe(201);
    const res = await buatSesi(cookie, "Sesi kedua");
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "sesi_aktif_masih_ada" });
    expect(repo.daftarSesi()).toHaveLength(1);
  });

  it("judul tidak valid dijawab 400 dan sesi tidak dibuat", async () => {
    const { repo } = siapkan();
    const cookie = await loginBerhasil();
    for (const payload of [{}, { title: "" }, { title: "   " }, { title: 5 }, { title: "ok", tambahan: 1 }]) {
      const res = await minta(cookie, "POST", "/api/dosen/sesi", { payload });
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toBe("permintaan_tidak_valid");
    }
    expect(repo.daftarSesi()).toHaveLength(0);
  });

  it("daftar sesi kosong di awal", async () => {
    siapkan();
    const cookie = await loginBerhasil();
    const res = await minta(cookie, "GET", "/api/dosen/sesi");
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([]);
  });

  it("daftar sesi memuat semua sesi, yang terbaru di depan, semuanya sesuai skema", async () => {
    const { jam } = siapkan();
    const cookie = await loginBerhasil();
    const pertama = (await buatSesi(cookie, "Pertama")).json();
    await minta(cookie, "POST", `/api/dosen/sesi/${pertama.id}/akhiri`);
    jam.t += 1000;
    const kedua = (await buatSesi(cookie, "Kedua")).json();
    const daftar = (await minta(cookie, "GET", "/api/dosen/sesi")).json();
    expect(daftar).toHaveLength(2);
    expect(daftar.map((s: { id: string }) => s.id)).toEqual([kedua.id, pertama.id]);
    for (const s of daftar) expect(skemaSesiDosen.safeParse(s).success).toBe(true);
    expect(daftar[1].status).toBe("selesai");
  });

  it("mengakhiri sesi: 200, siaran dipanggil dengan id, peristiwa tercatat, join_locked kembali false", async () => {
    const { jam, repo, siaran, statusJoin } = siapkan();
    const cookie = await loginBerhasil();
    const sesi = (await buatSesi(cookie)).json();
    await minta(cookie, "POST", `/api/dosen/sesi/${sesi.id}/kunci-join`, { payload: { locked: true } });
    expect(statusJoin.terkunci(sesi.id)).toBe(true);

    jam.t += 5000;
    const res = await minta(cookie, "POST", `/api/dosen/sesi/${sesi.id}/akhiri`);
    expect(res.statusCode).toBe(200);
    const hasil = res.json();
    expect(skemaSesiDosen.safeParse(hasil).success).toBe(true);
    expect(hasil).toMatchObject({ id: sesi.id, status: "selesai", ended_at: AWAL + 5000, join_locked: false });
    expect(statusJoin.terkunci(sesi.id)).toBe(false);
    expect(siaran).toHaveBeenCalledTimes(1);
    expect(siaran).toHaveBeenCalledWith(sesi.id);
    const peristiwa = repo.peristiwaTerbaru(sesi.id, 10);
    expect(peristiwa).toHaveLength(1);
    expect(peristiwa[0]).toMatchObject({ jenis: "sesi_berakhir", perangkat_id: null, waktu: AWAL + 5000 });
  });

  it("mengakhiri sesi yang sudah selesai dijawab 409 tanpa siaran atau peristiwa kedua", async () => {
    const { repo, siaran } = siapkan();
    const cookie = await loginBerhasil();
    const sesi = (await buatSesi(cookie)).json();
    await minta(cookie, "POST", `/api/dosen/sesi/${sesi.id}/akhiri`);
    const res = await minta(cookie, "POST", `/api/dosen/sesi/${sesi.id}/akhiri`);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "sesi_sudah_selesai" });
    expect(siaran).toHaveBeenCalledTimes(1);
    expect(repo.peristiwaTerbaru(sesi.id, 10)).toHaveLength(1);
  });

  it("setelah sesi diakhiri, sesi baru boleh dibuat", async () => {
    siapkan();
    const cookie = await loginBerhasil();
    const sesi = (await buatSesi(cookie)).json();
    await minta(cookie, "POST", `/api/dosen/sesi/${sesi.id}/akhiri`);
    const baru = await buatSesi(cookie, "Sesi baru");
    expect(baru.statusCode).toBe(201);
    expect(baru.json().id).not.toBe(sesi.id);
    expect(baru.json().code).not.toBe(sesi.code);
  });

  it("menghapus sesi aktif: 204, lalu 404, siaran dipanggil sekali", async () => {
    const { siaran, repo } = siapkan();
    const cookie = await loginBerhasil();
    const sesi = (await buatSesi(cookie)).json();
    const res = await minta(cookie, "DELETE", `/api/dosen/sesi/${sesi.id}`);
    expect(res.statusCode).toBe(204);
    expect(repo.ambilSesi(sesi.id)).toBeUndefined();
    expect(siaran).toHaveBeenCalledTimes(1);
    expect(siaran).toHaveBeenCalledWith(sesi.id);
    const lagi = await minta(cookie, "DELETE", `/api/dosen/sesi/${sesi.id}`);
    expect(lagi.statusCode).toBe(404);
    expect(lagi.json()).toEqual({ error: "sesi_tidak_ditemukan" });
    expect(siaran).toHaveBeenCalledTimes(1);
    expect((await minta(cookie, "GET", "/api/dosen/sesi")).json()).toEqual([]);
  });

  it("menghapus sesi yang sudah selesai tidak memanggil siaran", async () => {
    const { siaran } = siapkan();
    const cookie = await loginBerhasil();
    const sesi = (await buatSesi(cookie)).json();
    await minta(cookie, "POST", `/api/dosen/sesi/${sesi.id}/akhiri`);
    siaran.mockClear();
    const res = await minta(cookie, "DELETE", `/api/dosen/sesi/${sesi.id}`);
    expect(res.statusCode).toBe(204);
    expect(siaran).not.toHaveBeenCalled();
  });

  it("menghapus sesi aktif memungkinkan sesi baru dibuat dan melupakan kunci join", async () => {
    const { statusJoin } = siapkan();
    const cookie = await loginBerhasil();
    const sesi = (await buatSesi(cookie)).json();
    await minta(cookie, "POST", `/api/dosen/sesi/${sesi.id}/kunci-join`, { payload: { locked: true } });
    await minta(cookie, "DELETE", `/api/dosen/sesi/${sesi.id}`);
    expect(statusJoin.terkunci(sesi.id)).toBe(false);
    expect((await buatSesi(cookie)).statusCode).toBe(201);
  });
});

describe("kunci-join", () => {
  it("true mengunci dan false membuka lagi", async () => {
    const { statusJoin } = siapkan();
    const cookie = await loginBerhasil();
    const sesi = (await buatSesi(cookie)).json();
    const url = `/api/dosen/sesi/${sesi.id}/kunci-join`;

    const kunci = await minta(cookie, "POST", url, { payload: { locked: true } });
    expect(kunci.statusCode).toBe(200);
    expect(kunci.json().join_locked).toBe(true);
    expect(statusJoin.terkunci(sesi.id)).toBe(true);
    const daftar = (await minta(cookie, "GET", "/api/dosen/sesi")).json();
    expect(daftar[0].join_locked).toBe(true);

    const buka = await minta(cookie, "POST", url, { payload: { locked: false } });
    expect(buka.statusCode).toBe(200);
    expect(buka.json().join_locked).toBe(false);
    expect(statusJoin.terkunci(sesi.id)).toBe(false);
  });

  it("body salah dijawab 400 dan status tidak berubah", async () => {
    const { statusJoin } = siapkan();
    const cookie = await loginBerhasil();
    const sesi = (await buatSesi(cookie)).json();
    const url = `/api/dosen/sesi/${sesi.id}/kunci-join`;
    for (const payload of [{}, { locked: "ya" }, { locked: 1 }, { locked: true, lain: 1 }]) {
      const res = await minta(cookie, "POST", url, { payload });
      expect(res.statusCode).toBe(400);
    }
    expect(statusJoin.terkunci(sesi.id)).toBe(false);
  });

  it("sesi yang sudah selesai dijawab 409", async () => {
    const { statusJoin } = siapkan();
    const cookie = await loginBerhasil();
    const sesi = (await buatSesi(cookie)).json();
    await minta(cookie, "POST", `/api/dosen/sesi/${sesi.id}/akhiri`);
    const res = await minta(cookie, "POST", `/api/dosen/sesi/${sesi.id}/kunci-join`, { payload: { locked: true } });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "sesi_sudah_selesai" });
    expect(statusJoin.terkunci(sesi.id)).toBe(false);
  });
});

describe("ganti-kode", () => {
  it("kode berubah, sah, dan unik; kode lama tidak berlaku lagi", async () => {
    const { repo } = siapkan();
    const cookie = await loginBerhasil();
    const sesi = (await buatSesi(cookie)).json();
    const res = await minta(cookie, "POST", `/api/dosen/sesi/${sesi.id}/ganti-kode`);
    expect(res.statusCode).toBe(200);
    const baru = res.json();
    expect(skemaSesiDosen.safeParse(baru).success).toBe(true);
    expect(kodeJoin.safeParse(baru.code).success).toBe(true);
    expect(baru.code).not.toBe(sesi.code);
    expect(baru.id).toBe(sesi.id);
    expect(repo.ambilSesiAktifMenurutKode(baru.code)?.id).toBe(sesi.id);
    expect(repo.ambilSesiAktifMenurutKode(sesi.code)).toBeUndefined();
  });

  it("kode baru tidak pernah sama dengan kode sesi yang sudah selesai", async () => {
    siapkan();
    const cookie = await loginBerhasil();
    const lama = (await buatSesi(cookie)).json();
    await minta(cookie, "POST", `/api/dosen/sesi/${lama.id}/akhiri`);
    const kodeLama = new Set<string>([lama.code]);
    const sesi = (await buatSesi(cookie, "Baru")).json();
    kodeLama.add(sesi.code);
    for (let i = 0; i < 20; i++) {
      const res = await minta(cookie, "POST", `/api/dosen/sesi/${sesi.id}/ganti-kode`);
      expect(res.statusCode).toBe(200);
      expect(kodeLama.has(res.json().code)).toBe(false);
      kodeLama.add(res.json().code);
    }
  });

  it("sesi yang sudah selesai dijawab 409 dan kodenya tidak berubah", async () => {
    const { repo } = siapkan();
    const cookie = await loginBerhasil();
    const sesi = (await buatSesi(cookie)).json();
    await minta(cookie, "POST", `/api/dosen/sesi/${sesi.id}/akhiri`);
    const res = await minta(cookie, "POST", `/api/dosen/sesi/${sesi.id}/ganti-kode`);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "sesi_sudah_selesai" });
    expect(repo.ambilSesi(sesi.id)?.kode).toBe(sesi.code);
  });
});

describe("ID sesi pada path", () => {
  const rute: Array<["POST" | "DELETE", (id: string) => string, unknown?]> = [
    ["POST", (id) => `/api/dosen/sesi/${id}/akhiri`],
    ["DELETE", (id) => `/api/dosen/sesi/${id}`],
    ["POST", (id) => `/api/dosen/sesi/${id}/kunci-join`, { locked: true }],
    ["POST", (id) => `/api/dosen/sesi/${id}/ganti-kode`],
  ];

  it("ID yang bentuknya tidak valid dijawab 400", async () => {
    siapkan();
    const cookie = await loginBerhasil();
    for (const [metode, url, payload] of rute) {
      for (const id of ["BAD", "pendek", "HURUF-BESAR-1", "x".repeat(40), "a b c d e f g h"]) {
        const res = await minta(cookie, metode, url(encodeURIComponent(id)), { payload });
        expect(res.statusCode, `${metode} ${url(id)}`).toBe(400);
        expect(res.json()).toEqual({ error: "id_tidak_valid" });
      }
    }
  });

  it("ID yang bentuknya benar tetapi tidak ada dijawab 404", async () => {
    siapkan();
    const cookie = await loginBerhasil();
    for (const [metode, url, payload] of rute) {
      const res = await minta(cookie, metode, url("abcdefgh12"), { payload });
      expect(res.statusCode, `${metode} ${url("abcdefgh12")}`).toBe(404);
      expect(res.json()).toEqual({ error: "sesi_tidak_ditemukan" });
    }
  });

  it("siaran tidak dipanggil untuk ID yang tidak ada", async () => {
    const { siaran } = siapkan();
    const cookie = await loginBerhasil();
    await minta(cookie, "DELETE", "/api/dosen/sesi/abcdefgh12");
    await minta(cookie, "POST", "/api/dosen/sesi/abcdefgh12/akhiri");
    expect(siaran).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------

describe("Cache-Control dan log", () => {
  it("semua jawaban /api/dosen memakai Cache-Control no-store (sukses maupun galat)", async () => {
    siapkan();
    const hasil: LightMyRequestResponse[] = [];
    hasil.push(await minta(null, "GET", "/api/dosen/sesi")); // 401
    hasil.push(await masuk({ origin: null })); // 403
    hasil.push(await masuk({ sandi: "salah-terus-menerus" })); // 401
    hasil.push(await masuk({ payload: {} })); // 400
    const ok = await masuk(); // 204
    hasil.push(ok);
    const cookie = ambilCookie(ok);
    hasil.push(await minta(cookie, "GET", "/api/dosen/sesi")); // 200
    hasil.push(await buatSesi(cookie)); // 201
    hasil.push(await minta(cookie, "POST", "/api/dosen/sesi/abcdefgh12/akhiri")); // 404
    hasil.push(await minta(cookie, "POST", "/api/dosen/logout")); // 204
    for (const r of hasil) expect(r.headers["cache-control"], `status ${r.statusCode}`).toBe("no-store");
  });

  it("kata sandi dan token tidak muncul di log", async () => {
    const baris: string[] = [];
    const stream = new Writable({
      write(potongan, _enc, selesai) {
        baris.push(potongan.toString());
        selesai();
      },
    });
    siapkan({ logger: { ...OPSI_LOGGER, stream } });
    const SALAH = "SANDI-SALAH-RAHASIA-777";
    await masuk({ sandi: SALAH });
    await masuk({ sandi: SALAH, ip: ipKe(5) });
    const res = await masuk();
    const cookie = ambilCookie(res);
    await minta(cookie, "POST", "/api/dosen/logout");
    const log = baris.join("");
    expect(log.length).toBeGreaterThan(0); // memang ada yang tercatat
    expect(log).toContain("login dosen gagal");
    expect(log).not.toContain(SALAH);
    expect(log).not.toContain(SANDI);
    expect(log).not.toContain(cookie.replace("dosen=", ""));
  });
});
