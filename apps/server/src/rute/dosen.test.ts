import { request, type IncomingMessage } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { Writable } from "node:stream";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { kodeJoin, MAKS_KOTAK_RIWAYAT, skemaMonitorTokenJawaban, skemaRiwayatJawaban, skemaPerintahJawaban, skemaSesiDosen, skemaTantanganAktif } from "@iot/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OPSI_LOGGER, bangunAplikasi } from "../aplikasi.js";
import { bukaBasisData } from "../db/basisdata.js";
import { buatRepositori, type Repositori } from "../db/repositori.js";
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
  /** bungkus repositori (mis. untuk menyimulasikan galat database) */
  ubahRepo?: (repo: Repositori) => Repositori;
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
    repo: opsi.ubahRepo ? opsi.ubahRepo(repo) : repo,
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
  method: "GET" | "POST" | "PATCH" | "DELETE",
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
  // Diubah karena review 3.3 Q3: logout kini bebas cookie (lihat blok "Logout" di bawah).
  it("tanpa cookie dijawab 401 untuk semua rute selain login dan logout", async () => {
    siapkan();
    expect((await minta(null, "GET", "/api/dosen/sesi")).statusCode).toBe(401);
    expect((await minta(null, "POST", "/api/dosen/sesi", { payload: { title: "X" } })).statusCode).toBe(401);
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

// ---------------------------------------------------------------------------
// Review 3.3 Q3: logout bebas cookie, tetapi Origin tetap wajib.

describe("Logout (review 3.3 Q3)", () => {
  it("logout tanpa cookie dijawab 204 dan meminta peramban menghapus cookie", async () => {
    siapkan();
    const res = await minta(null, "POST", "/api/dosen/logout");
    expect(res.statusCode).toBe(204);
    const hapus = res.cookies.find((x) => x.name === "dosen");
    expect(hapus).toBeDefined();
    expect(hapus?.path).toBe("/api/dosen");
    expect(hapus?.value).toBe("");
    // Set-Cookie berisi tanggal kedaluwarsa lampau atau Max-Age 0
    expect(String(res.headers["set-cookie"])).toMatch(/Expires=Thu, 01 Jan 1970|Max-Age=0/i);
  });

  it("logout dengan cookie palsu juga 204 (tidak membocorkan apakah cookie sah)", async () => {
    siapkan();
    expect((await minta(`dosen=${"a".repeat(64)}`, "POST", "/api/dosen/logout")).statusCode).toBe(204);
  });

  it("logout tanpa Origin ditolak 403 origin_ditolak, dengan atau tanpa cookie", async () => {
    siapkan();
    const cookie = await loginBerhasil();
    for (const c of [null, cookie]) {
      const res = await minta(c, "POST", "/api/dosen/logout", { origin: null });
      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual({ error: "origin_ditolak" });
    }
    // logout yang ditolak tidak mencabut login
    expect((await minta(cookie, "GET", "/api/dosen/sesi")).statusCode).toBe(200);
  });

  it("logout dengan Origin milik situs lain ditolak 403", async () => {
    siapkan();
    const res = await minta(null, "POST", "/api/dosen/logout", { origin: "https://situs-jahat.example" });
    expect(res.statusCode).toBe(403);
  });

  it("logout dengan cookie sah mencabut login: cookie itu lalu 401 di GET /api/dosen/sesi", async () => {
    siapkan();
    const cookie = await loginBerhasil();
    expect((await minta(cookie, "GET", "/api/dosen/sesi")).statusCode).toBe(200);
    expect((await minta(cookie, "POST", "/api/dosen/logout")).statusCode).toBe(204);
    const res = await minta(cookie, "GET", "/api/dosen/sesi");
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: "belum_login" });
  });
});

// ---------------------------------------------------------------------------
// Review 3.3 Q1: pagar rute /api/dosen.

/**
 * Ambil semua rute /api/dosen* terdaftar (metode + path) dari app.printRoutes. Keluarannya berupa
 * pohon (tiap tingkat menjorok 4 karakter), jadi path penuh disusun dari potongan di tiap tingkat.
 */
function rutePrefixDosen(): { metode: string; path: string }[] {
  const teks = app.printRoutes({ commonPrefix: false });
  const hasil: { metode: string; path: string }[] = [];
  const tumpukan: string[] = [];
  for (const baris of teks.split("\n")) {
    const m = /[├└]── (\S+)(?: \(([^)]*)\))?\s*$/u.exec(baris);
    if (!m) continue;
    const tingkat = baris.search(/[├└]/u) / 4;
    tumpukan.length = tingkat;
    tumpukan.push(m[1]!);
    const path = tumpukan.join("");
    if (!m[2] || !path.startsWith("/api/dosen")) continue;
    for (const metode of m[2].split(",").map((x) => x.trim())) {
      if (metode === "HEAD" || metode === "OPTIONS") continue;
      hasil.push({ metode, path });
    }
  }
  return hasil;
}

describe("Pagar rute dosen (review 3.3 Q1)", () => {
  it("setiap rute terdaftar di bawah /api/dosen selain login dan logout dijawab 401 tanpa cookie", async () => {
    siapkan();
    await app.ready();
    const semua = rutePrefixDosen();
    // pengaman: daftar rute memang terbaca (login, logout, dan rute sesi)
    expect(semua.length).toBeGreaterThanOrEqual(8);
    const dijaga = semua.filter((r) => r.path !== "/api/dosen/login" && r.path !== "/api/dosen/logout");
    expect(dijaga.length).toBeGreaterThanOrEqual(6);
    for (const r of dijaga) {
      const url = r.path.replace(/:[A-Za-z_]+/g, "abcdefgh12");
      const res = await app.inject({
        method: r.metode as "GET" | "POST" | "DELETE" | "PATCH" | "PUT",
        url,
        headers: { origin: ORIGIN_LOKAL }, // Origin sah supaya yang menolak adalah pemeriksaan cookie
        payload: r.metode === "GET" || r.metode === "DELETE" ? undefined : {},
      });
      expect(res.statusCode, `${r.metode} ${url}`).toBe(401);
      expect(res.json(), `${r.metode} ${url}`).toEqual({ error: "belum_login" });
    }
  });

  it("rute /api/dosen/xyz yang didaftarkan di akar aplikasi membuat perakitan gagal", async () => {
    siapkan();
    await expect(
      (async () => {
        app.get("/api/dosen/xyz", async () => ({ rahasia: true }));
        await app.ready();
      })(),
    ).rejects.toThrow(/plugin dosen/);
  });

  it("rute /api/dosen/xyz di plugin lain (tanpa prefix) membuat perakitan gagal", async () => {
    siapkan();
    await expect(
      (async () => {
        await app.register(async (lain) => {
          lain.get("/api/dosen/xyz", async () => ({ rahasia: true }));
        });
        await app.ready();
      })(),
    ).rejects.toThrow(/plugin dosen/);
  });

  it("rute yang jatuh ke /api/dosen lewat prefix plugin lain juga ditolak", async () => {
    siapkan();
    await expect(
      (async () => {
        await app.register(
          async (lain) => {
            lain.post("/dosen/xyz", async () => ({}));
          },
          { prefix: "/api" },
        );
        await app.ready();
      })(),
    ).rejects.toThrow(/plugin dosen/);
  });

  it("rute non-dosen seperti /api/lain tetap bisa didaftarkan dan dijawab", async () => {
    siapkan();
    app.get("/api/lain", async () => ({ ok: true }));
    await app.ready();
    const res = await app.inject({ method: "GET", url: "/api/lain" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
  });

  it("rute yang sudah ada tetap di URL yang sama", async () => {
    siapkan();
    await app.ready();
    const rute = rutePrefixDosen().map((r) => `${r.metode} ${r.path}`);
    expect(rute).toEqual(
      expect.arrayContaining([
        "POST /api/dosen/login",
        "POST /api/dosen/logout",
        "GET /api/dosen/sesi",
        "POST /api/dosen/sesi",
        "DELETE /api/dosen/sesi/:id",
        "POST /api/dosen/sesi/:id/akhiri",
        "POST /api/dosen/sesi/:id/kunci-join",
        "POST /api/dosen/sesi/:id/ganti-kode",
      ]),
    );
    expect((await app.inject({ method: "GET", url: "/api/info" })).statusCode).toBe(200);
    expect((await masuk()).statusCode).toBe(204);
  });
});

// ---------------------------------------------------------------------------
// Review 3.3 Q2: galat UNIQUE dari indeks satu_sesi_aktif dipetakan ke 409.

describe("POST /api/dosen/sesi: galat indeks satu sesi aktif (review 3.3 Q2)", () => {
  it("bila cek di rute terlewat tetapi DB menolak (UNIQUE sesi.status), jawabannya 409 sesi_aktif_masih_ada", async () => {
    // Simulasi balapan: sesiAktifTerbaru pura-pura kosong padahal sudah ada sesi aktif.
    const { repo } = siapkan({ ubahRepo: (r) => ({ ...r, sesiAktifTerbaru: () => undefined }) });
    repo.buatSesi({ id: "sudahada01", kode: "AAAAAA", judul: "Sudah Ada", dibuat_pada: 1 });
    const cookie = await loginBerhasil();
    const res = await buatSesi(cookie, "Sesi Kedua");
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "sesi_aktif_masih_ada" });
    expect(repo.daftarSesi()).toHaveLength(1);
  });

  it("cek biasa di rute: sesi aktif sudah ada, jawabannya 409 yang sama", async () => {
    siapkan();
    const cookie = await loginBerhasil();
    expect((await buatSesi(cookie)).statusCode).toBe(201);
    const res = await buatSesi(cookie, "Kedua");
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "sesi_aktif_masih_ada" });
  });

  it("galat lain dari buatSesi dijawab 500 kesalahan_server tanpa membocorkan pesan", async () => {
    siapkan({
      ubahRepo: (r) => ({
        ...r,
        buatSesi: () => {
          throw new Error("disk penuh rahasia-internal");
        },
      }),
    });
    const cookie = await loginBerhasil();
    const res = await buatSesi(cookie);
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: "kesalahan_server" });
    expect(res.body).not.toContain("rahasia-internal");
  });

  it("galat UNIQUE dari kolom lain (bukan sesi.status) tetap 500, bukan 409", async () => {
    siapkan({
      ubahRepo: (r) => ({
        ...r,
        buatSesi: () => {
          throw Object.assign(new Error("UNIQUE constraint failed: sesi.kode"), {
            code: "SQLITE_CONSTRAINT_UNIQUE",
          });
        },
      }),
    });
    const cookie = await loginBerhasil();
    const res = await buatSesi(cookie);
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: "kesalahan_server" });
  });

  it("setelah sesi aktif diakhiri, sesi baru boleh dibuat lagi", async () => {
    siapkan();
    const cookie = await loginBerhasil();
    const id = (await buatSesi(cookie)).json().id as string;
    expect((await minta(cookie, "POST", `/api/dosen/sesi/${id}/akhiri`)).statusCode).toBe(200);
    expect((await buatSesi(cookie, "Kedua")).statusCode).toBe(201);
  });
});

// ---------------------------------------------------------------------------
// Review 3.3 Q4: log peringatan saat ember global login gagal habis.

describe("Log batas global login gagal (review 3.3 Q4)", () => {
  function logTiruan() {
    const baris: string[] = [];
    const stream = new Writable({
      write(potongan, _enc, selesai) {
        baris.push(potongan.toString());
        selesai();
      },
    });
    const jumlahBatasGlobal = () => baris.filter((b) => b.includes("batas global")).length;
    return { baris, stream, jumlahBatasGlobal };
  }
  const SALAH = "SANDI-SALAH-RAHASIA-888";

  it("peringatan 'batas global' muncul tepat saat kegagalan ke-20, tidak sebelum dan tidak sesudahnya", async () => {
    const { baris, stream, jumlahBatasGlobal } = logTiruan();
    siapkan({ logger: { ...OPSI_LOGGER, stream } });
    for (let i = 1; i <= 19; i++) {
      expect((await masuk({ sandi: SALAH, ip: ipKe(i) })).statusCode).toBe(401);
    }
    expect(jumlahBatasGlobal()).toBe(0);
    expect((await masuk({ sandi: SALAH, ip: ipKe(20) })).statusCode).toBe(401);
    expect(jumlahBatasGlobal()).toBe(1);
    // percobaan berikutnya ditolak 429 dan tidak mengulang peringatan
    expect((await masuk({ sandi: SALAH, ip: ipKe(21) })).statusCode).toBe(429);
    expect(jumlahBatasGlobal()).toBe(1);
    const log = baris.join("");
    expect(log).not.toContain(SALAH);
    expect(log).not.toContain(SANDI);
  });

  it("kegagalan dari localhost tidak memicu peringatan batas global", async () => {
    const { stream, jumlahBatasGlobal } = logTiruan();
    siapkan({ logger: { ...OPSI_LOGGER, stream } });
    for (let i = 0; i < 30; i++) await masuk({ sandi: SALAH });
    expect(jumlahBatasGlobal()).toBe(0);
  });

  it("setelah ember terisi penuh lalu habis lagi, peringatan muncul sekali lagi", async () => {
    const { stream, jumlahBatasGlobal } = logTiruan();
    const { jam } = siapkan({ logger: { ...OPSI_LOGGER, stream } });
    for (let i = 1; i <= 20; i++) await masuk({ sandi: SALAH, ip: ipKe(i) });
    expect(jumlahBatasGlobal()).toBe(1);
    jam.t += 10 * 60_000;
    for (let i = 1; i <= 20; i++) await masuk({ sandi: SALAH, ip: ipKe(i) });
    expect(jumlahBatasGlobal()).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// Tugas 3.5: token monitor proyektor dan mengeluarkan perangkat
// ---------------------------------------------------------------------------

describe("POST /api/dosen/monitor-token (tugas 3.5)", () => {
  it("tanpa cookie login ditolak 401", async () => {
    siapkan();
    expect((await minta(null, "POST", "/api/dosen/monitor-token")).statusCode).toBe(401);
  });

  it("tanpa Origin ditolak 403", async () => {
    siapkan();
    const cookie = await loginBerhasil();
    const res = await minta(cookie, "POST", "/api/dosen/monitor-token", { origin: null });
    expect(res.statusCode).toBe(403);
  });

  it("tanpa sesi aktif dijawab 409 tidak_ada_sesi_aktif", async () => {
    siapkan();
    const cookie = await loginBerhasil();
    const res = await minta(cookie, "POST", "/api/dosen/monitor-token");
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "tidak_ada_sesi_aktif" });
  });

  it("sesi sudah diakhiri tidak dihitung aktif", async () => {
    siapkan();
    const cookie = await loginBerhasil();
    const id = (await buatSesi(cookie)).json().id as string;
    await minta(cookie, "POST", `/api/dosen/sesi/${id}/akhiri`);
    expect((await minta(cookie, "POST", "/api/dosen/monitor-token")).statusCode).toBe(409);
  });

  it("201 dengan jawaban lolos skema, no-store, dan berlaku 8 jam", async () => {
    siapkan();
    const cookie = await loginBerhasil();
    const sesi = (await buatSesi(cookie)).json();
    const res = await minta(cookie, "POST", "/api/dosen/monitor-token");
    expect(res.statusCode).toBe(201);
    expect(res.headers["cache-control"]).toBe("no-store");
    const j = skemaMonitorTokenJawaban.parse(res.json());
    expect(j.session_id).toBe(sesi.id);
    expect(j.mqtt_path).toBe("/mqtt");
    expect(j.expires_at).toBe(AWAL + 8 * 60 * 60 * 1000);
  });

  it("batas 5 token per sesi: yang ke-6 ditolak 409 batas_token_monitor", async () => {
    siapkan();
    const cookie = await loginBerhasil();
    await buatSesi(cookie);
    for (let i = 0; i < 5; i++) {
      expect((await minta(cookie, "POST", "/api/dosen/monitor-token")).statusCode).toBe(201);
    }
    const res = await minta(cookie, "POST", "/api/dosen/monitor-token");
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "batas_token_monitor" });
  });
});

describe("POST /api/dosen/perangkat/:id/keluarkan (tugas 3.5)", () => {
  const tambahHp = (repo: Repositori, id = "perang01") =>
    repo.tambahPerangkat({
      id,
      sesi_id: "sesi0001",
      nama_panggilan: "Rina",
      jenis: "hp",
      platform: "android",
      token_hash: "h",
      bergabung_pada: AWAL,
    });

  async function siapkanDenganHp() {
    const s = siapkan();
    const cookie = await loginBerhasil();
    s.repo.buatSesi({ id: "sesi0001", kode: "ABC234", judul: "Kelas", dibuat_pada: AWAL });
    tambahHp(s.repo);
    return { ...s, cookie };
  }

  it("tanpa cookie 401 dan tanpa Origin 403", async () => {
    await siapkanDenganHp();
    expect((await minta(null, "POST", "/api/dosen/perangkat/perang01/keluarkan")).statusCode).toBe(401);
    const cookie = await loginBerhasil();
    const res = await minta(cookie, "POST", "/api/dosen/perangkat/perang01/keluarkan", { origin: null });
    expect(res.statusCode).toBe(403);
  });

  it("204: perangkat dicabut, peristiwa dikeluarkan dicatat, broker diberi tahu", async () => {
    const { repo, cookie } = await siapkanDenganHp();
    const spy = vi.spyOn(app.mqtt, "keluarkanPerangkat");
    const res = await minta(cookie, "POST", "/api/dosen/perangkat/perang01/keluarkan");
    expect(res.statusCode).toBe(204);
    expect(res.body).toBe("");
    expect(res.headers["cache-control"]).toBe("no-store");
    const p = repo.ambilPerangkat("perang01")!;
    expect(p.dicabut_pada).toBe(AWAL);
    expect(p.status).toBe("offline");
    expect(spy).toHaveBeenCalledWith("sesi0001", "perang01");
    const ev = repo.peristiwaTerbaru("sesi0001", 10).filter((e) => e.jenis === "dikeluarkan");
    expect(ev).toHaveLength(1);
    expect(ev[0]!.perangkat_id).toBe("perang01");
  });

  it("kedua kali dijawab 409 sudah_dikeluarkan, tanpa peristiwa ganda dan broker tidak dipanggil lagi", async () => {
    const { repo, cookie } = await siapkanDenganHp();
    const spy = vi.spyOn(app.mqtt, "keluarkanPerangkat");
    await minta(cookie, "POST", "/api/dosen/perangkat/perang01/keluarkan");
    const res = await minta(cookie, "POST", "/api/dosen/perangkat/perang01/keluarkan");
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "sudah_dikeluarkan" });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(repo.peristiwaTerbaru("sesi0001", 10).filter((e) => e.jenis === "dikeluarkan")).toHaveLength(1);
  });

  it("ID tak valid 400, ID tak dikenal 404", async () => {
    const { cookie } = await siapkanDenganHp();
    for (const id of ["A", "ab", "HURUF-BESAR", "x".repeat(40)]) {
      const res = await minta(cookie, "POST", `/api/dosen/perangkat/${id}/keluarkan`);
      expect(res.statusCode, id).toBe(400);
      expect(res.json()).toEqual({ error: "id_tidak_valid" });
    }
    const res = await minta(cookie, "POST", "/api/dosen/perangkat/tidakada1/keluarkan");
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: "perangkat_tidak_ditemukan" });
  });
});

describe("POST /api/dosen/sesi/:id/tantangan (3.8b)", () => {
  const MULAI = { action: "mulai", kind: "lompat_n", target: 20, duration_s: 60 };
  const urlTantangan = (id: string) => `/api/dosen/sesi/${id}/tantangan`;
  const siapkanSesi = async () => {
    const s = siapkan();
    const cookie = await loginBerhasil();
    const sesi = (await buatSesi(cookie)).json() as { id: string };
    return { ...s, cookie, sesi };
  };
  const barisTantangan = (repo: Repositori) =>
    (repo as unknown as { ambilTantangan: Repositori["ambilTantangan"] }).ambilTantangan;

  it("mulai: 201 dengan bentuk {id, kind, target, ends_at} yang sesuai skema", async () => {
    const { cookie, sesi } = await siapkanSesi();
    const res = await minta(cookie, "POST", urlTantangan(sesi.id), { payload: MULAI });
    expect(res.statusCode).toBe(201);
    const j = res.json();
    expect(skemaTantanganAktif.safeParse(j).success).toBe(true);
    expect(j).toEqual({ id: j.id, kind: "lompat_n", target: 20, ends_at: AWAL + 60_000 });
  });

  it("mulai: baris DB berstatus berjalan dan peristiwa tantangan_mulai tercatat", async () => {
    const { cookie, sesi, repo } = await siapkanSesi();
    const j = (await minta(cookie, "POST", urlTantangan(sesi.id), { payload: MULAI })).json();
    expect(barisTantangan(repo).call(repo, j.id)).toMatchObject({
      sesi_id: sesi.id,
      jenis: "lompat_n",
      target: 20,
      status: "berjalan",
      mulai_pada: AWAL,
      berakhir_pada: AWAL + 60_000,
    });
    expect(repo.peristiwaTerbaru(sesi.id, 20).filter((e) => e.jenis === "tantangan_mulai")).toHaveLength(1);
  });

  it("mulai kedua saat masih berjalan: 409 tantangan_berjalan dan tidak ada baris kedua", async () => {
    const { cookie, sesi, repo, jam } = await siapkanSesi();
    await minta(cookie, "POST", urlTantangan(sesi.id), { payload: MULAI });
    jam.t += 2000; // lewati batas laju R-2
    const res = await minta(cookie, "POST", urlTantangan(sesi.id), { payload: { ...MULAI, kind: "langkah_n" } });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "tantangan_berjalan" });
    expect(repo.peristiwaTerbaru(sesi.id, 20).filter((e) => e.jenis === "tantangan_mulai")).toHaveLength(1);
  });

  it("batal: 204, baris DB menjadi batal; batal lagi 409 tidak_ada_tantangan", async () => {
    const { cookie, sesi, repo, jam } = await siapkanSesi();
    const j = (await minta(cookie, "POST", urlTantangan(sesi.id), { payload: MULAI })).json();
    jam.t += 2000; // lewati batas laju R-2
    const res = await minta(cookie, "POST", urlTantangan(sesi.id), { payload: { action: "batal" } });
    expect(res.statusCode).toBe(204);
    expect(res.body).toBe("");
    expect(barisTantangan(repo).call(repo, j.id)!.status).toBe("batal");
    jam.t += 2000;
    const lagi = await minta(cookie, "POST", urlTantangan(sesi.id), { payload: { action: "batal" } });
    expect(lagi.statusCode).toBe(409);
    expect(lagi.json()).toEqual({ error: "tidak_ada_tantangan" });
  });

  it("batal tanpa pernah mulai: 409 tidak_ada_tantangan", async () => {
    const { cookie, sesi } = await siapkanSesi();
    const res = await minta(cookie, "POST", urlTantangan(sesi.id), { payload: { action: "batal" } });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "tidak_ada_tantangan" });
  });

  it("setelah dibatalkan, tantangan baru boleh dimulai", async () => {
    const { cookie, sesi, jam } = await siapkanSesi();
    await minta(cookie, "POST", urlTantangan(sesi.id), { payload: MULAI });
    jam.t += 2000; // lewati batas laju R-2
    await minta(cookie, "POST", urlTantangan(sesi.id), { payload: { action: "batal" } });
    jam.t += 2000;
    const res = await minta(cookie, "POST", urlTantangan(sesi.id), { payload: { action: "mulai", kind: "semua_diam", target: 5, duration_s: 30 } });
    expect(res.statusCode).toBe(201);
    expect(res.json().kind).toBe("semua_diam");
  });

  describe("batas laju mulai/batal (R-2)", () => {
    it("mulai lalu batal langsung: 429 terlalu_sering dengan Retry-After, tantangan tetap berjalan", async () => {
      const { cookie, sesi, repo } = await siapkanSesi();
      const j = (await minta(cookie, "POST", urlTantangan(sesi.id), { payload: MULAI })).json();
      const res = await minta(cookie, "POST", urlTantangan(sesi.id), { payload: { action: "batal" } });
      expect(res.statusCode).toBe(429);
      expect(res.json()).toEqual({ error: "terlalu_sering" });
      expect(Number(res.headers["retry-after"])).toBeGreaterThanOrEqual(1);
      expect(Number(res.headers["retry-after"])).toBeLessThanOrEqual(2);
      expect(barisTantangan(repo).call(repo, j.id)!.status).toBe("berjalan");
    });

    it("setelah 2 detik permintaan boleh lagi; sebelum itu masih ditolak", async () => {
      const { cookie, sesi, jam } = await siapkanSesi();
      await minta(cookie, "POST", urlTantangan(sesi.id), { payload: MULAI });
      jam.t += 1000;
      expect((await minta(cookie, "POST", urlTantangan(sesi.id), { payload: { action: "batal" } })).statusCode).toBe(429);
      jam.t += 1000;
      expect((await minta(cookie, "POST", urlTantangan(sesi.id), { payload: { action: "batal" } })).statusCode).toBe(204);
    });

    it("body salah tidak memakan jatah", async () => {
      const { cookie, sesi } = await siapkanSesi();
      for (let i = 0; i < 5; i++) {
        expect((await minta(cookie, "POST", urlTantangan(sesi.id), { payload: { action: "lari" } })).statusCode).toBe(400);
      }
      expect((await minta(cookie, "POST", urlTantangan(sesi.id), { payload: MULAI })).statusCode).toBe(201);
    });

    it("ID tak dikenal (404) dan sesi selesai (409) tidak memakan jatah sesi lain", async () => {
      const { cookie, sesi } = await siapkanSesi();
      for (let i = 0; i < 3; i++) {
        expect((await minta(cookie, "POST", urlTantangan("tidakada1"), { payload: MULAI })).statusCode).toBe(404);
      }
      expect((await minta(cookie, "POST", urlTantangan(sesi.id), { payload: MULAI })).statusCode).toBe(201);
    });

    it("sesi selesai dijawab 409 berulang-ulang tanpa pernah 429", async () => {
      const { cookie, sesi } = await siapkanSesi();
      await minta(cookie, "POST", `/api/dosen/sesi/${sesi.id}/akhiri`);
      for (let i = 0; i < 4; i++) {
        expect((await minta(cookie, "POST", urlTantangan(sesi.id), { payload: MULAI })).statusCode).toBe(409);
      }
    });

    it("jawaban 429 tidak menulis DB maupun peristiwa baru", async () => {
      const { cookie, sesi, repo } = await siapkanSesi();
      await minta(cookie, "POST", urlTantangan(sesi.id), { payload: MULAI });
      const sebelum = repo.peristiwaTerbaru(sesi.id, 50).length;
      for (let i = 0; i < 3; i++) {
        const res = await minta(cookie, "POST", urlTantangan(sesi.id), { payload: { action: "batal" } });
        expect(res.statusCode).toBe(429);
      }
      expect(repo.peristiwaTerbaru(sesi.id, 50)).toHaveLength(sebelum);
    });
  });

  it("body salah ditolak 400 dan tidak ada tantangan tercipta", async () => {
    const { cookie, sesi, repo } = await siapkanSesi();
    const salah: unknown[] = [
      {},
      { action: "mulai" },
      { action: "lari" },
      { ...MULAI, kind: "terbang" },
      { ...MULAI, target: 0 },
      { ...MULAI, target: 201 },
      { ...MULAI, duration_s: 9 },
      { ...MULAI, duration_s: 601 },
      { ...MULAI, ekstra: 1 },
      { action: "mulai", kind: "semua_diam", target: 100, duration_s: 30 }, // diam lebih lama dari durasi
      { action: "batal", ekstra: 1 },
    ];
    for (const payload of salah) {
      const res = await minta(cookie, "POST", urlTantangan(sesi.id), { payload });
      expect(res.statusCode, JSON.stringify(payload)).toBe(400);
    }
    expect(repo.peristiwaTerbaru(sesi.id, 20).filter((e) => e.jenis === "tantangan_mulai")).toHaveLength(0);
  });

  it("sesi yang sudah selesai: 409 sesi_sudah_selesai", async () => {
    const { cookie, sesi } = await siapkanSesi();
    await minta(cookie, "POST", `/api/dosen/sesi/${sesi.id}/akhiri`);
    const res = await minta(cookie, "POST", urlTantangan(sesi.id), { payload: MULAI });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "sesi_sudah_selesai" });
  });

  it("ID tak valid 400, ID tidak ada 404", async () => {
    const { cookie } = await siapkanSesi();
    const a = await minta(cookie, "POST", urlTantangan("AB"), { payload: MULAI });
    expect(a.statusCode).toBe(400);
    expect(a.json()).toEqual({ error: "id_tidak_valid" });
    const b = await minta(cookie, "POST", urlTantangan("tidakada1"), { payload: MULAI });
    expect(b.statusCode).toBe(404);
    expect(b.json()).toEqual({ error: "sesi_tidak_ditemukan" });
  });

  it("tanpa login 401", async () => {
    const { cookie, sesi } = await siapkanSesi();
    expect(cookie).toBeTruthy();
    const res = await minta(null, "POST", urlTantangan(sesi.id), { payload: MULAI });
    expect(res.statusCode).toBe(401);
  });

  it("tanpa header Origin 403 dan tantangan tidak dimulai", async () => {
    const { cookie, sesi, repo } = await siapkanSesi();
    const res = await minta(cookie, "POST", urlTantangan(sesi.id), { payload: MULAI, origin: null });
    expect(res.statusCode).toBe(403);
    expect(repo.peristiwaTerbaru(sesi.id, 20).filter((e) => e.jenis === "tantangan_mulai")).toHaveLength(0);
    const asing = await minta(cookie, "POST", urlTantangan(sesi.id), { payload: MULAI, origin: "https://situs-jahat.example" });
    expect(asing.statusCode).toBe(403);
  });
});

describe("POST /api/dosen/sesi/:id/perintah (3.8c)", () => {
  const GETAR = { to: "semua", type: "getar", pattern: [100, 50, 100] };
  const WARNA = { to: "semua", type: "warna", color: "#ff0000", duration_ms: 500 };
  const PESAN = { to: "semua", type: "pesan", text: "Rahasia: jawabannya 42" };
  const urlPerintah = (id: string) => `/api/dosen/sesi/${id}/perintah`;

  /** Sesi aktif lewat API, dua HP asli (perang01, perang02), satu virtual, dan satu HP milik sesi lain. */
  const siapkanSesi = async () => {
    const s = siapkan();
    // sesi lain dibuat dulu dan diakhiri, supaya sesi aktif baru lolos indeks "satu sesi aktif"
    s.repo.buatSesi({ id: "sesilain", kode: "XYZ234", judul: "Lain", dibuat_pada: AWAL });
    s.repo.akhiriSesi("sesilain", AWAL);
    const cookie = await loginBerhasil();
    const sesi = (await buatSesi(cookie)).json() as { id: string };
    const tambah = (id: string, sesiId: string, jenis: "hp" | "virtual" = "hp") =>
      s.repo.tambahPerangkat({
        id,
        sesi_id: sesiId,
        nama_panggilan: `Nama-${id}`,
        jenis,
        platform: jenis === "hp" ? "android" : "sim",
        token_hash: "h",
        bergabung_pada: AWAL,
      });
    tambah("perang01", sesi.id);
    tambah("perang02", sesi.id);
    tambah("virtual1", sesi.id, "virtual");
    tambah("hplain01", "sesilain");
    const kirim = (payload: unknown, url = urlPerintah(sesi.id)) => minta(cookie, "POST", url, { payload });
    const peristiwaPerintah = () => s.repo.peristiwaTerbaru(sesi.id, 200).filter((e) => e.jenis === "perintah");
    return { ...s, cookie, sesi, tambah, kirim, peristiwaPerintah };
  };

  describe("jalur normal dan bentuk jawaban", () => {
    it("getar ke satu HP: 200 {sent:1} dan broker dipanggil dengan isi yang sama", async () => {
      const { kirim, sesi } = await siapkanSesi();
      const spy = vi.spyOn(app.mqtt, "kirimPerintah");
      const body = { to: "perang01", type: "getar", pattern: [200] };
      const res = await kirim(body);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ sent: 1 });
      expect(res.headers["cache-control"]).toBe("no-store");
      expect(spy).toHaveBeenCalledWith(sesi.id, body);
    });

    it("warna dan pesan ke satu HP juga dijawab {sent:1}", async () => {
      const { kirim, jam } = await siapkanSesi();
      const a = await kirim({ ...WARNA, to: "perang01" });
      expect(a.statusCode).toBe(200);
      expect(a.json()).toEqual({ sent: 1 });
      jam.t += 1000;
      const b = await kirim({ ...PESAN, to: "perang02" });
      expect(b.statusCode).toBe(200);
      expect(b.json()).toEqual({ sent: 1 });
    });

    it("jawaban sesuai skemaPerintahJawaban (hanya kunci sent)", async () => {
      const { kirim } = await siapkanSesi();
      const res = await kirim({ ...GETAR, to: "perang01" });
      expect(skemaPerintahJawaban.safeParse(res.json()).success).toBe(true);
      expect(Object.keys(res.json())).toEqual(["sent"]);
    });

    it("getar/warna ke semua: sent = jumlah HP aktif (virtual dan yang dicabut tidak dihitung)", async () => {
      const { kirim, repo, jam } = await siapkanSesi();
      repo.tambahPerangkat({
        id: "perang03",
        sesi_id: repo.sesiAktifTerbaru()!.id,
        nama_panggilan: "Tiga",
        jenis: "hp",
        platform: "ios",
        token_hash: "h",
        bergabung_pada: AWAL,
      });
      repo.cabutPerangkat("perang03", AWAL);
      expect((await kirim(GETAR)).json()).toEqual({ sent: 2 });
      jam.t += 1000;
      expect((await kirim(WARNA)).json()).toEqual({ sent: 2 });
    });

    it("pesan ke semua: sent = 1 (satu siaran) berapa pun jumlah HP", async () => {
      const { kirim } = await siapkanSesi();
      expect((await kirim(PESAN)).json()).toEqual({ sent: 1 });
    });

    it("ke semua saat belum ada HP sama sekali: sent = 0 untuk getar", async () => {
      const s = siapkan();
      const cookie = await loginBerhasil();
      const sesi = (await buatSesi(cookie)).json() as { id: string };
      const res = await minta(cookie, "POST", urlPerintah(sesi.id), { payload: GETAR });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ sent: 0 });
      expect(s.repo.peristiwaTerbaru(sesi.id, 10).filter((e) => e.jenis === "perintah")).toHaveLength(1);
    });
  });

  describe("urutan cek dan kode galat", () => {
    it("ID sesi tak valid 400 id_tidak_valid, ID tak dikenal 404 sesi_tidak_ditemukan", async () => {
      const { kirim } = await siapkanSesi();
      const a = await kirim(GETAR, urlPerintah("AB"));
      expect(a.statusCode).toBe(400);
      expect(a.json()).toEqual({ error: "id_tidak_valid" });
      const b = await kirim(GETAR, urlPerintah("tidakada1"));
      expect(b.statusCode).toBe(404);
      expect(b.json()).toEqual({ error: "sesi_tidak_ditemukan" });
    });

    it("body rusak ditolak 400 dan tidak ada yang dikirim", async () => {
      const { kirim, peristiwaPerintah } = await siapkanSesi();
      const spy = vi.spyOn(app.mqtt, "kirimPerintah");
      const salah: unknown[] = [
        undefined,
        {},
        { type: "getar", pattern: [1] }, // tanpa to
        { to: "semua", type: "getar" }, // tanpa pattern
        { to: "semua", type: "getar", pattern: [] },
        { to: "semua", type: "getar", pattern: new Array(11).fill(1) },
        { to: "semua", type: "getar", pattern: [1001] },
        { to: "semua", type: "getar", pattern: [-1] },
        { to: "semua", type: "warna", color: "merah", duration_ms: 500 },
        { to: "semua", type: "warna", color: "#ff0000", duration_ms: 0 },
        { to: "semua", type: "warna", color: "#ff0000", duration_ms: 10_001 },
        { to: "semua", type: "pesan", text: "" },
        { to: "semua", type: "pesan", text: "   " },
        { to: "semua", type: "pesan", text: "x".repeat(121) },
        { to: "semua", type: "pesan", text: "baris1\nbaris2" },
        { to: "semua", type: "dikeluarkan" },
        { to: "semua", type: "tantangan_selesai", challenge_id: "abcdefgh", rank: 1 },
        { ...GETAR, ekstra: 1 },
        { ...GETAR, to: "BUKAN ID" },
        { ...GETAR, to: 5 },
      ];
      for (const payload of salah) {
        const res = await kirim(payload);
        expect(res.statusCode, JSON.stringify(payload)).toBe(400);
      }
      expect(spy).not.toHaveBeenCalled();
      expect(peristiwaPerintah()).toHaveLength(0);
    });

    it("sesi sudah selesai: 409 sesi_sudah_selesai dan tidak ada yang dikirim", async () => {
      const { kirim, sesi, cookie, peristiwaPerintah } = await siapkanSesi();
      await minta(cookie, "POST", `/api/dosen/sesi/${sesi.id}/akhiri`);
      const spy = vi.spyOn(app.mqtt, "kirimPerintah");
      const res = await kirim({ ...GETAR, to: "perang01" });
      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual({ error: "sesi_sudah_selesai" });
      expect(spy).not.toHaveBeenCalled();
      expect(peristiwaPerintah()).toHaveLength(0);
    });

    it("body rusak lebih dulu daripada sesi selesai: 400, bukan 409", async () => {
      const { kirim, sesi, cookie } = await siapkanSesi();
      await minta(cookie, "POST", `/api/dosen/sesi/${sesi.id}/akhiri`);
      expect((await kirim({ to: "semua", type: "getar" })).statusCode).toBe(400);
    });

    it("tujuan yang tidak ada: 404 perangkat_tidak_ditemukan", async () => {
      const { kirim } = await siapkanSesi();
      const res = await kirim({ ...GETAR, to: "tidakada1" });
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: "perangkat_tidak_ditemukan" });
    });

    it("HP milik sesi lain dijawab sama dengan yang tidak ada (404), tanpa kirim", async () => {
      const { kirim, peristiwaPerintah } = await siapkanSesi();
      const spy = vi.spyOn(app.mqtt, "kirimPerintah");
      const res = await kirim({ ...GETAR, to: "hplain01" });
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: "perangkat_tidak_ditemukan" });
      expect(spy).not.toHaveBeenCalled();
      expect(peristiwaPerintah()).toHaveLength(0);
    });

    it("perangkat virtual tidak bisa dituju: 404 perangkat_tidak_ditemukan", async () => {
      const { kirim } = await siapkanSesi();
      const res = await kirim({ ...GETAR, to: "virtual1" });
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: "perangkat_tidak_ditemukan" });
    });

    it("HP yang sudah dikeluarkan: 409 sudah_dikeluarkan dan tidak ada yang dikirim", async () => {
      const { kirim, repo, peristiwaPerintah } = await siapkanSesi();
      repo.cabutPerangkat("perang01", AWAL);
      const spy = vi.spyOn(app.mqtt, "kirimPerintah");
      const res = await kirim({ ...GETAR, to: "perang01" });
      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual({ error: "sudah_dikeluarkan" });
      expect(spy).not.toHaveBeenCalled();
      expect(peristiwaPerintah()).toHaveLength(0);
    });
  });

  describe("peristiwa perintah (K13, P3)", () => {
    it("ke satu HP: detail persis {type,to:'satu',jumlah:1} dan perangkat_id = HP itu", async () => {
      const { kirim, peristiwaPerintah } = await siapkanSesi();
      await kirim({ to: "perang02", type: "warna", color: "#00ff00", duration_ms: 300 });
      const ev = peristiwaPerintah();
      expect(ev).toHaveLength(1);
      expect(ev[0]!.perangkat_id).toBe("perang02");
      expect(ev[0]!.waktu).toBe(AWAL);
      expect(JSON.parse(ev[0]!.detail!)).toEqual({ type: "warna", to: "satu", jumlah: 1 });
    });

    it("ke semua: perangkat_id null dan detail {type,to:'semua',jumlah:N}", async () => {
      const { kirim, peristiwaPerintah, jam } = await siapkanSesi();
      await kirim(GETAR);
      jam.t += 1000;
      await kirim(PESAN);
      const ev = peristiwaPerintah();
      expect(ev).toHaveLength(2);
      const rinci = ev.map((e) => ({ id: e.perangkat_id, d: JSON.parse(e.detail!) }));
      expect(rinci).toContainEqual({ id: null, d: { type: "getar", to: "semua", jumlah: 2 } });
      expect(rinci).toContainEqual({ id: null, d: { type: "pesan", to: "semua", jumlah: 1 } });
    });

    it("tidak memuat teks pesan, warna, maupun pola getar", async () => {
      const { kirim, peristiwaPerintah, jam } = await siapkanSesi();
      await kirim(PESAN);
      jam.t += 1000;
      await kirim({ ...WARNA, color: "#abcdef" });
      jam.t += 1000;
      await kirim({ ...GETAR, pattern: [777, 333] });
      const semua = JSON.stringify(peristiwaPerintah());
      expect(semua).not.toContain("Rahasia");
      expect(semua).not.toContain("jawabannya");
      expect(semua).not.toContain("abcdef");
      expect(semua).not.toContain("777");
      expect(semua).not.toContain("pattern");
      expect(semua).not.toContain("duration_ms");
    });

    it("galat saat mencatat peristiwa: tetap 200 {sent} dan galat masuk log", async () => {
      const baris: string[] = [];
      const s = siapkan({
        logger: {
          ...OPSI_LOGGER,
          stream: new Writable({
            write(p, _e, selesai) {
              baris.push(p.toString());
              selesai();
            },
          }),
        },
        ubahRepo: (r) => ({
          ...r,
          catatPeristiwa: (p) => {
            if (p.jenis === "perintah") throw new Error("db rusak (tiruan)");
            r.catatPeristiwa(p);
          },
        }),
      });
      const cookie = await loginBerhasil();
      const sesi = (await buatSesi(cookie)).json() as { id: string };
      s.repo.tambahPerangkat({
        id: "perang01",
        sesi_id: sesi.id,
        nama_panggilan: "Rina",
        jenis: "hp",
        platform: "android",
        token_hash: "h",
        bergabung_pada: AWAL,
      });
      const res = await minta(cookie, "POST", urlPerintah(sesi.id), { payload: { ...GETAR, to: "perang01" } });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ sent: 1 });
      expect(baris.join("")).toContain("catat peristiwa perintah gagal");
    });
  });

  describe("batas laju (K10)", () => {
    const retryAfter = (r: LightMyRequestResponse) => Number(r.headers["retry-after"]);

    it("per tujuan: permintaan kedua ke HP yang sama dalam 1 detik ditolak 429 + Retry-After", async () => {
      const { kirim, peristiwaPerintah } = await siapkanSesi();
      const spy = vi.spyOn(app.mqtt, "kirimPerintah");
      expect((await kirim({ ...GETAR, to: "perang01" })).statusCode).toBe(200);
      const res = await kirim({ ...GETAR, to: "perang01" });
      expect(res.statusCode).toBe(429);
      expect(res.json()).toEqual({ error: "terlalu_sering" });
      expect(retryAfter(res)).toBe(1);
      expect(spy).toHaveBeenCalledTimes(1);
      expect(peristiwaPerintah()).toHaveLength(1);
    });

    it("per tujuan: setelah 1 detik boleh lagi, 999 ms belum", async () => {
      const { kirim, jam } = await siapkanSesi();
      await kirim({ ...GETAR, to: "perang01" });
      jam.t += 999;
      expect((await kirim({ ...GETAR, to: "perang01" })).statusCode).toBe(429);
      jam.t += 1;
      expect((await kirim({ ...GETAR, to: "perang01" })).statusCode).toBe(200);
    });

    it("jenis perintah berbeda ke tujuan yang sama tetap berbagi jatah", async () => {
      const { kirim } = await siapkanSesi();
      await kirim({ ...GETAR, to: "perang01" });
      expect((await kirim({ ...PESAN, to: "perang01" })).statusCode).toBe(429);
    });

    it("tujuan berbeda tidak saling memblokir", async () => {
      const { kirim } = await siapkanSesi();
      expect((await kirim({ ...GETAR, to: "perang01" })).statusCode).toBe(200);
      expect((await kirim({ ...GETAR, to: "perang02" })).statusCode).toBe(200);
    });

    it("'semua' punya ember sendiri, terpisah dari satu HP", async () => {
      const { kirim } = await siapkanSesi();
      expect((await kirim(GETAR)).statusCode).toBe(200);
      expect((await kirim({ ...GETAR, to: "perang01" })).statusCode).toBe(200);
      expect((await kirim(GETAR)).statusCode).toBe(429);
      expect((await kirim({ ...GETAR, to: "perang01" })).statusCode).toBe(429);
    });

    it("per sesi: 30 permintaan ke 30 tujuan berbeda lolos, ke-31 ditolak 429 dengan Retry-After 2", async () => {
      const { kirim, tambah, sesi } = await siapkanSesi();
      const ids = Array.from({ length: 29 }, (_, i) => `massal${String(i).padStart(2, "0")}`);
      for (const id of ids) tambah(id, sesi.id);
      const tujuan = ["semua", "perang01", ...ids]; // 31 tujuan berbeda
      expect(tujuan).toHaveLength(31);
      for (const to of tujuan.slice(0, 30)) {
        const res = await kirim({ ...GETAR, to });
        expect(res.statusCode, to).toBe(200);
      }
      const res = await kirim({ ...GETAR, to: tujuan[30] });
      expect(res.statusCode).toBe(429);
      expect(res.json()).toEqual({ error: "terlalu_sering" });
      expect(retryAfter(res)).toBe(2);
    });

    it("per sesi: terisi lagi setelah 2 detik, 1 detik belum cukup", async () => {
      const { kirim, tambah, sesi, jam } = await siapkanSesi();
      const ids = Array.from({ length: 30 }, (_, i) => `massal${String(i).padStart(2, "0")}`);
      for (const id of ids) tambah(id, sesi.id);
      for (const id of ids) expect((await kirim({ ...GETAR, to: id })).statusCode).toBe(200);
      expect((await kirim({ ...GETAR, to: "perang01" })).statusCode).toBe(429);
      jam.t += 1000;
      expect((await kirim({ ...GETAR, to: "perang01" })).statusCode).toBe(429);
      jam.t += 1000;
      expect((await kirim({ ...GETAR, to: "perang01" })).statusCode).toBe(200);
    });

    it("per sesi: 1 permintaan per detik terus-menerus akhirnya ditolak (isi ulang 0,5/dtk < pemakaian 1/dtk)", async () => {
      const { kirim, jam } = await siapkanSesi();
      let diterima = 0;
      let ditolakPada = 0;
      for (let i = 1; i <= 70 && !ditolakPada; i++) {
        const res = await kirim({ ...GETAR, to: "perang01" });
        if (res.statusCode === 200) diterima++;
        else {
          expect(res.statusCode).toBe(429);
          ditolakPada = i;
        }
        jam.t += 1000;
      }
      expect(ditolakPada).toBeGreaterThan(0);
      expect(diterima).toBe(59);
    });

    it("ditolak ember sesi tidak memakan ember tujuan (Retry-After tetap 2, bukan 1)", async () => {
      const { kirim, tambah, sesi } = await siapkanSesi();
      const ids = Array.from({ length: 30 }, (_, i) => `massal${String(i).padStart(2, "0")}`);
      for (const id of ids) tambah(id, sesi.id);
      for (const id of ids) await kirim({ ...GETAR, to: id });
      // ember "perang01" masih penuh; ember sesi kosong
      const a = await kirim({ ...GETAR, to: "perang01" });
      expect(a.statusCode).toBe(429);
      expect(retryAfter(a)).toBe(2);
      // Bila ember tujuan ikut terpakai oleh penolakan pertama, penolakan kedua datang dari ember tujuan (1 dtk).
      const b = await kirim({ ...GETAR, to: "perang01" });
      expect(b.statusCode).toBe(429);
      expect(retryAfter(b)).toBe(2);
    });

    it("ditolak ember tujuan tidak memakan ember sesi: 1 diterima + 29 ditolak + 29 tujuan lain semuanya lolos", async () => {
      const { kirim, tambah, sesi } = await siapkanSesi();
      const ids = Array.from({ length: 29 }, (_, i) => `massal${String(i).padStart(2, "0")}`);
      for (const id of ids) tambah(id, sesi.id);
      expect((await kirim({ ...GETAR, to: "perang01" })).statusCode).toBe(200);
      for (let i = 0; i < 29; i++) expect((await kirim({ ...GETAR, to: "perang01" })).statusCode).toBe(429);
      for (const id of ids) expect((await kirim({ ...GETAR, to: id })).statusCode, id).toBe(200);
      expect((await kirim(GETAR)).statusCode).toBe(429); // jatah sesi memang habis tepat di 30
    });

    it("400, 404, dan 409 tidak memakan jatah tujuan maupun sesi", async () => {
      const { kirim, repo, tambah, sesi, cookie } = await siapkanSesi();
      repo.cabutPerangkat("perang02", AWAL);
      // 40 permintaan gagal dengan jenis galat berbeda, ke tujuan yang nanti dipakai
      for (let i = 0; i < 10; i++) {
        expect((await kirim({ to: "perang01", type: "getar" })).statusCode).toBe(400);
        expect((await kirim({ ...GETAR, to: "tidakada1" })).statusCode).toBe(404);
        expect((await kirim({ ...GETAR, to: "virtual1" })).statusCode).toBe(404);
        expect((await kirim({ ...GETAR, to: "perang02" })).statusCode).toBe(409);
      }
      expect((await kirim({ ...GETAR, to: "perang01" })).statusCode).toBe(200);
      // jatah sesi masih utuh: 29 lagi lolos
      const ids = Array.from({ length: 29 }, (_, i) => `massal${String(i).padStart(2, "0")}`);
      for (const id of ids) tambah(id, sesi.id);
      for (const id of ids) expect((await kirim({ ...GETAR, to: id })).statusCode, id).toBe(200);
      // sesi selesai: 409 berulang tanpa pernah 429
      await minta(cookie, "POST", `/api/dosen/sesi/${sesi.id}/akhiri`);
      for (let i = 0; i < 3; i++) expect((await kirim({ ...GETAR, to: "perang01" })).statusCode).toBe(409);
    });

    // Catatan (review 3.8c R-C): bahwa kunci ember memuat ID sesi tidak bisa diuji lewat rute,
    // karena hanya satu sesi aktif boleh ada; tes ini hanya membuktikan 404 sesi tak dikenal.
    it("permintaan ke sesi tak dikenal (404) tidak mengubah jatah sesi aktif", async () => {
      const { kirim } = await siapkanSesi();
      await kirim({ ...GETAR, to: "perang01" });
      expect((await kirim({ ...GETAR, to: "perang01" }, urlPerintah("tidakada1"))).statusCode).toBe(404);
      expect((await kirim({ ...GETAR, to: "perang02" })).statusCode).toBe(200);
    });
  });

  describe("penjaga dosen", () => {
    it("tanpa cookie 401 dan perintah tidak terkirim", async () => {
      const { sesi } = await siapkanSesi();
      const spy = vi.spyOn(app.mqtt, "kirimPerintah");
      const res = await minta(null, "POST", urlPerintah(sesi.id), { payload: GETAR });
      expect(res.statusCode).toBe(401);
      expect(spy).not.toHaveBeenCalled();
    });

    it("tanpa Origin 403 dan Origin asing 403, perintah tidak terkirim", async () => {
      const { sesi, cookie } = await siapkanSesi();
      const spy = vi.spyOn(app.mqtt, "kirimPerintah");
      expect((await minta(cookie, "POST", urlPerintah(sesi.id), { payload: GETAR, origin: null })).statusCode).toBe(403);
      const asing = await minta(cookie, "POST", urlPerintah(sesi.id), { payload: GETAR, origin: "https://situs-jahat.example" });
      expect(asing.statusCode).toBe(403);
      expect(spy).not.toHaveBeenCalled();
    });
  });
});

describe("teks tak terlihat ditolak di ujung rute (review 3.8c R-B)", () => {
  it("POST perintah dengan pesan hanya karakter tak terlihat dijawab 400 dan tidak terkirim", async () => {
    siapkan();
    const cookie = await loginBerhasil();
    const sesi = (await buatSesi(cookie)).json() as { id: string };
    const spy = vi.spyOn(app.mqtt, "kirimPerintah");
    const res = await minta(cookie, "POST", `/api/dosen/sesi/${sesi.id}/perintah`, {
      payload: { to: "semua", type: "pesan", text: "\u034F" },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("permintaan_tidak_valid");
    expect(spy).not.toHaveBeenCalled();
  });

  it("POST sesi dengan judul hanya variation selector dijawab 400 dan sesi tidak dibuat", async () => {
    const { repo } = siapkan();
    const cookie = await loginBerhasil();
    const res = await minta(cookie, "POST", "/api/dosen/sesi", { payload: { title: "\uFE0F" } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("permintaan_tidak_valid");
    expect(repo.daftarSesi()).toHaveLength(0);
  });
});

describe("POST /api/dosen/sesi/:id/keluarkan-massal (3.8d)", () => {
  const URL = (id = "sesi0001") => `/api/dosen/sesi/${id}/keluarkan-massal`;
  const hpBaru = (id: string, o: Partial<Parameters<Repositori["tambahPerangkat"]>[0]> = {}) => ({
    id,
    sesi_id: "sesi0001",
    nama_panggilan: `Nama ${id}`,
    jenis: "hp" as const,
    platform: "android" as const,
    token_hash: "h",
    bergabung_pada: AWAL,
    ...o,
  });

  /** Sesi lain (selesai) berisi HP "lain0001"; sesi aktif berisi HP hp000001..3 dan virtual "virt0001". */
  async function siapkanMassal(opsi: Opsi = {}) {
    const s = siapkan(opsi);
    const cookie = await loginBerhasil();
    s.repo.buatSesi({ id: "sesi0002", kode: "XYZ789", judul: "Lama", dibuat_pada: AWAL - 10 });
    s.repo.tambahPerangkat(hpBaru("lain0001", { sesi_id: "sesi0002" }));
    s.repo.akhiriSesi("sesi0002", AWAL - 5);
    s.repo.buatSesi({ id: "sesi0001", kode: "ABC234", judul: "Kelas", dibuat_pada: AWAL });
    for (const id of ["hp000001", "hp000002", "hp000003"]) s.repo.tambahPerangkat(hpBaru(id));
    s.repo.tambahPerangkat(hpBaru("virt0001", { jenis: "virtual", platform: "sim" as const }));
    return { ...s, cookie };
  }
  const kirim = (cookie: string | null, ids: unknown, url = URL(), origin?: string | null) =>
    minta(cookie, "POST", url, { payload: { device_ids: ids }, ...(origin === undefined ? {} : { origin }) });
  const cabut = (repo: Repositori, id: string) => repo.ambilPerangkat(id)!.dicabut_pada;
  const kejadian = (repo: Repositori, sesi = "sesi0001") =>
    repo.peristiwaTerbaru(sesi, 100).filter((e) => e.jenis === "dikeluarkan");

  it("tanpa cookie 401 dan tanpa Origin 403; tidak ada yang berubah", async () => {
    const { repo, cookie } = await siapkanMassal();
    const spy = vi.spyOn(app.mqtt, "keluarkanPerangkat");
    expect((await kirim(null, ["hp000001"])).statusCode).toBe(401);
    expect((await kirim(cookie, ["hp000001"], URL(), null)).statusCode).toBe(403);
    expect((await kirim(cookie, ["hp000001"], URL(), "https://situs-jahat.example")).statusCode).toBe(403);
    expect(cabut(repo, "hp000001")).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });

  it("200: semua HP dicabut, peristiwa satu per HP, broker diberi tahu tiap HP, removed=n skipped=0", async () => {
    const { repo, cookie } = await siapkanMassal();
    const spy = vi.spyOn(app.mqtt, "keluarkanPerangkat");
    const res = await kirim(cookie, ["hp000001", "hp000002"]);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ removed: 2, skipped: 0 });
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(cabut(repo, "hp000001")).toBe(AWAL);
    expect(cabut(repo, "hp000002")).toBe(AWAL);
    expect(cabut(repo, "hp000003")).toBeNull();
    expect(repo.ambilPerangkat("hp000001")!.status).toBe("offline");
    expect(kejadian(repo).map((e) => e.perangkat_id).sort()).toEqual(["hp000001", "hp000002"]);
    expect(spy.mock.calls).toEqual([
      ["sesi0001", "hp000001"],
      ["sesi0001", "hp000002"],
    ]);
  });

  it("satu HP saja diterima (batas bawah) dan 100 ID sah berformat benar tetapi tak dikenal ditolak 404", async () => {
    const { repo, cookie } = await siapkanMassal();
    const res = await kirim(cookie, ["hp000003"]);
    expect(res.json()).toEqual({ removed: 1, skipped: 0 });
    const banyak = Array.from({ length: 100 }, (_, i) => `asing${String(i).padStart(3, "0")}`);
    expect((await kirim(cookie, banyak)).statusCode).toBe(404);
    expect(kejadian(repo)).toHaveLength(1);
  });

  it("ID ganda dibuang: dicabut sekali, hanya satu peristiwa, removed=1 skipped=0", async () => {
    const { repo, cookie } = await siapkanMassal();
    const spy = vi.spyOn(app.mqtt, "keluarkanPerangkat");
    const res = await kirim(cookie, ["hp000001", "hp000001", "hp000001"]);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ removed: 1, skipped: 0 });
    expect(kejadian(repo)).toHaveLength(1);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("HP yang sudah dikeluarkan dihitung skipped: tidak dicabut ulang, tanpa peristiwa baru, broker tak dipanggil untuknya", async () => {
    const { repo, cookie } = await siapkanMassal();
    repo.cabutPerangkat("hp000001", AWAL - 1);
    const spy = vi.spyOn(app.mqtt, "keluarkanPerangkat");
    const res = await kirim(cookie, ["hp000001", "hp000002"]);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ removed: 1, skipped: 1 });
    expect(cabut(repo, "hp000001")).toBe(AWAL - 1);
    expect(kejadian(repo).map((e) => e.perangkat_id)).toEqual(["hp000002"]);
    expect(spy.mock.calls).toEqual([["sesi0001", "hp000002"]]);
  });

  it("semua sudah dikeluarkan: 200 removed=0 skipped=n (bukan galat)", async () => {
    const { cookie } = await siapkanMassal();
    expect((await kirim(cookie, ["hp000001", "hp000002"])).statusCode).toBe(200);
    const res = await kirim(cookie, ["hp000001", "hp000002"]);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ removed: 0, skipped: 2 });
  });

  it("skipped dihitung dari ID unik, bukan dari ID mentah", async () => {
    const { repo, cookie } = await siapkanMassal();
    repo.cabutPerangkat("hp000001", AWAL - 1);
    const res = await kirim(cookie, ["hp000001", "hp000001", "hp000002", "hp000002"]);
    expect(res.json()).toEqual({ removed: 1, skipped: 1 });
  });

  describe("satu ID bermasalah menolak seluruh permintaan dengan 404 perangkat_tidak_ditemukan, tanpa perubahan", () => {
    const cek = async (idBermasalah: string) => {
      const { repo, cookie } = await siapkanMassal();
      const spy = vi.spyOn(app.mqtt, "keluarkanPerangkat");
      // HP sah di DEPAN dan di BELAKANG ID bermasalah: keduanya tidak boleh ikut berubah
      const res = await kirim(cookie, ["hp000001", idBermasalah, "hp000002"]);
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: "perangkat_tidak_ditemukan" });
      for (const id of ["hp000001", "hp000002", "hp000003", "virt0001", "lain0001"]) {
        expect(cabut(repo, id), id).toBeNull();
      }
      expect(kejadian(repo)).toEqual([]);
      expect(kejadian(repo, "sesi0002")).toEqual([]);
      expect(spy).not.toHaveBeenCalled();
    };
    it("ID tidak ada", () => cek("tidakada1"));
    it("ID milik sesi lain", () => cek("lain0001"));
    it("ID perangkat virtual", () => cek("virt0001"));
  });

  it("jawaban 404 sama untuk tidak ada, sesi lain, dan virtual (tidak membocorkan keberadaan)", async () => {
    const { cookie } = await siapkanMassal();
    const badan = [];
    for (const id of ["tidakada1", "lain0001", "virt0001"]) badan.push((await kirim(cookie, [id])).body);
    expect(new Set(badan).size).toBe(1);
  });

  it("HP sesi lain yang sudah dicabut tetap 404 (bukan skipped)", async () => {
    const { repo, cookie } = await siapkanMassal();
    repo.cabutPerangkat("lain0001", AWAL - 1);
    const res = await kirim(cookie, ["lain0001"]);
    expect(res.statusCode).toBe(404);
  });

  describe("body tidak valid: 400 permintaan_tidak_valid, tanpa perubahan", () => {
    it.each([
      ["daftar kosong", { device_ids: [] }],
      ["101 ID", { device_ids: Array.from({ length: 101 }, (_, i) => `perang${String(i).padStart(3, "0")}`) }],
      ["ID tak sah", { device_ids: ["HP"] }],
      ["field tambahan", { device_ids: ["hp000001"], semua: true }],
      ["field hilang", {}],
      ["bukan array", { device_ids: "hp000001" }],
    ])("%s", async (_n, payload) => {
      const { repo, cookie } = await siapkanMassal();
      const res = await minta(cookie, "POST", URL(), { payload });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ error: "permintaan_tidak_valid" });
      expect(cabut(repo, "hp000001")).toBeNull();
      expect(kejadian(repo)).toEqual([]);
    });

    it("tanpa body sama sekali juga 400", async () => {
      const { cookie } = await siapkanMassal();
      const res = await minta(cookie, "POST", URL());
      expect(res.statusCode).toBe(400);
    });
  });

  describe("sesi", () => {
    it("ID sesi tidak valid 400 id_tidak_valid", async () => {
      const { cookie } = await siapkanMassal();
      const res = await kirim(cookie, ["hp000001"], URL("AB"));
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({ error: "id_tidak_valid" });
    });

    it("sesi tidak ada 404 sesi_tidak_ditemukan", async () => {
      const { cookie } = await siapkanMassal();
      const res = await kirim(cookie, ["hp000001"], URL("tidakada1"));
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: "sesi_tidak_ditemukan" });
    });

    it("sesi selesai 409 sesi_sudah_selesai, HP tidak berubah", async () => {
      const { repo, cookie } = await siapkanMassal();
      repo.akhiriSesi("sesi0001", AWAL + 1);
      const spy = vi.spyOn(app.mqtt, "keluarkanPerangkat");
      const res = await kirim(cookie, ["hp000001"]);
      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual({ error: "sesi_sudah_selesai" });
      expect(cabut(repo, "hp000001")).toBeNull();
      expect(kejadian(repo)).toEqual([]);
      expect(spy).not.toHaveBeenCalled();
    });

    it("HP sesi lama lewat URL sesi lama (selesai): tetap 409, bukan dicabut", async () => {
      const { repo, cookie } = await siapkanMassal();
      const res = await kirim(cookie, ["lain0001"], URL("sesi0002"));
      expect(res.statusCode).toBe(409);
      expect(cabut(repo, "lain0001")).toBeNull();
    });
  });

  describe("urutan pemeriksaan", () => {
    it("sesi tidak ada didahulukan dari body tidak valid (404, bukan 400)", async () => {
      const { cookie } = await siapkanMassal();
      const res = await minta(cookie, "POST", URL("tidakada1"), { payload: { device_ids: [] } });
      expect(res.statusCode).toBe(404);
    });

    it("body tidak valid didahulukan dari sesi selesai (400, bukan 409)", async () => {
      const { repo, cookie } = await siapkanMassal();
      repo.akhiriSesi("sesi0001", AWAL + 1);
      const res = await minta(cookie, "POST", URL(), { payload: { device_ids: [] } });
      expect(res.statusCode).toBe(400);
    });

    it("sesi selesai didahulukan dari ID asing (409, bukan 404)", async () => {
      const { repo, cookie } = await siapkanMassal();
      repo.akhiriSesi("sesi0001", AWAL + 1);
      const res = await kirim(cookie, ["tidakada1"]);
      expect(res.statusCode).toBe(409);
    });

    it("ID asing didahulukan: tidak ada HP sah yang sempat dicabut sebelum 404", async () => {
      const { repo, cookie } = await siapkanMassal();
      const res = await kirim(cookie, ["hp000001", "tidakada1"]);
      expect(res.statusCode).toBe(404);
      expect(cabut(repo, "hp000001")).toBeNull();
    });
  });

  describe("galat MQTT", () => {
    const barisLog = (log: string[]) =>
      log.join("").split("\n").filter((l) => l.includes("putuskan perangkat yang dikeluarkan gagal"));
    const penampung = () => {
      const log: string[] = [];
      const stream = new Writable({
        write(potongan, _enc, selesai) {
          log.push(potongan.toString());
          selesai();
        },
      });
      return { log, logger: { ...OPSI_LOGGER, stream } };
    };

    it("galat pada HP pertama dicatat ke log; HP kedua tetap diproses; jawaban 200 removed=2", async () => {
      const { log, logger } = penampung();
      const { repo, cookie } = await siapkanMassal({ logger });
      const spy = vi.spyOn(app.mqtt, "keluarkanPerangkat").mockImplementationOnce(() => {
        throw new Error("mqtt rusak (tiruan)");
      });
      const res = await kirim(cookie, ["hp000001", "hp000002", "hp000003"]);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ removed: 3, skipped: 0 });
      expect(spy.mock.calls.map((c) => c[1])).toEqual(["hp000001", "hp000002", "hp000003"]);
      expect(barisLog(log)).toHaveLength(1);
      expect(barisLog(log)[0]).toContain("mqtt rusak (tiruan)");
      // DB sudah benar walau MQTT gagal
      expect(cabut(repo, "hp000001")).toBe(AWAL);
      expect(kejadian(repo)).toHaveLength(3);
    });

    it("keluarkan tunggal: galat MQTT dicatat ke log dan jawaban tetap 204", async () => {
      const { log, logger } = penampung();
      const { repo, cookie } = await siapkanMassal({ logger });
      vi.spyOn(app.mqtt, "keluarkanPerangkat").mockImplementation(() => {
        throw new Error("mqtt rusak (tiruan)");
      });
      const res = await minta(cookie, "POST", "/api/dosen/perangkat/hp000001/keluarkan");
      expect(res.statusCode).toBe(204);
      expect(barisLog(log)).toHaveLength(1);
      expect(cabut(repo, "hp000001")).toBe(AWAL);
      expect(kejadian(repo)).toHaveLength(1);
    });
  });

  describe("keluarkan tunggal memakai transaksi yang sama", () => {
    // 3.9 (keputusan lead P4): keluarkan tunggal disamakan dengan massal; sebelumnya 204 lalu 409.
    it("HP dari sesi lama (selesai): 409 sesi_sudah_selesai, tidak ada yang berubah", async () => {
      const { repo, cookie } = await siapkanMassal();
      const spy = vi.spyOn(app.mqtt, "keluarkanPerangkat");
      const a = await minta(cookie, "POST", "/api/dosen/perangkat/lain0001/keluarkan");
      expect(a.statusCode).toBe(409);
      expect(a.json()).toEqual({ error: "sesi_sudah_selesai" });
      expect(kejadian(repo, "sesi0002")).toHaveLength(0);
      expect(repo.ambilPerangkat("lain0001")!.dicabut_pada).toBeNull();
      expect(spy).not.toHaveBeenCalled();
    });

    it("perangkat virtual: 404 perangkat_tidak_ditemukan, tidak dicabut", async () => {
      const { repo, cookie } = await siapkanMassal();
      const res = await minta(cookie, "POST", "/api/dosen/perangkat/virt0001/keluarkan");
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: "perangkat_tidak_ditemukan" });
      expect(repo.ambilPerangkat("virt0001")!.dicabut_pada).toBeNull();
    });
  });
});

describe("PATCH /api/dosen/perangkat/:id ganti nama (3.8d, K12/K13)", () => {
  const URL = (id = "hp000001") => `/api/dosen/perangkat/${id}`;
  const hpBaru = (id: string, nama: string, o: Partial<Parameters<Repositori["tambahPerangkat"]>[0]> = {}) => ({
    id,
    sesi_id: "sesi0001",
    nama_panggilan: nama,
    jenis: "hp" as const,
    platform: "android" as const,
    token_hash: "h",
    bergabung_pada: AWAL,
    ...o,
  });

  /** Sesi aktif sesi0001: HP Rina (hp000001), Budi (hp000002), virtual Sim (virt0001). Sesi lama: HP Lama (lain0001). */
  async function siapkanGanti(opsi: Opsi = {}) {
    const s = siapkan(opsi);
    const cookie = await loginBerhasil();
    s.repo.buatSesi({ id: "sesi0002", kode: "XYZ789", judul: "Lama", dibuat_pada: AWAL - 10 });
    s.repo.tambahPerangkat(hpBaru("lain0001", "Lama", { sesi_id: "sesi0002" }));
    s.repo.akhiriSesi("sesi0002", AWAL - 5);
    s.repo.buatSesi({ id: "sesi0001", kode: "ABC234", judul: "Kelas", dibuat_pada: AWAL });
    s.repo.tambahPerangkat(hpBaru("hp000001", "Rina"));
    s.repo.tambahPerangkat(hpBaru("hp000002", "Budi"));
    s.repo.tambahPerangkat(hpBaru("virt0001", "Sim", { jenis: "virtual", platform: "sim" as const }));
    return { ...s, cookie };
  }
  const ganti = (cookie: string | null, nickname: unknown, id = "hp000001", origin?: string | null) =>
    minta(cookie, "PATCH", URL(id), { payload: { nickname }, ...(origin === undefined ? {} : { origin }) });
  const nama = (repo: Repositori, id: string) => repo.ambilPerangkat(id)!.nama_panggilan;
  const penampung = () => {
    const log: string[] = [];
    const stream = new Writable({
      write(potongan, _enc, selesai) {
        log.push(potongan.toString());
        selesai();
      },
    });
    return { log, logger: { ...OPSI_LOGGER, stream } };
  };

  it("tanpa cookie 401 dan tanpa Origin atau Origin asing 403; nama dan broker tidak berubah", async () => {
    const { repo, cookie } = await siapkanGanti();
    const spy = vi.spyOn(app.mqtt, "kirimNamaDiganti");
    expect((await ganti(null, "Bagus")).statusCode).toBe(401);
    expect((await ganti(cookie, "Bagus", "hp000001", null)).statusCode).toBe(403);
    expect((await ganti(cookie, "Bagus", "hp000001", "https://situs-jahat.example")).statusCode).toBe(403);
    expect(nama(repo, "hp000001")).toBe("Rina");
    expect(spy).not.toHaveBeenCalled();
  });

  it("200: nama diganti di DB, jawaban {device_id, nickname}, broker diberi tahu sekali", async () => {
    const { repo, cookie } = await siapkanGanti();
    const spy = vi.spyOn(app.mqtt, "kirimNamaDiganti");
    const res = await ganti(cookie, "Bagus");
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ device_id: "hp000001", nickname: "Bagus" });
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(nama(repo, "hp000001")).toBe("Bagus");
    expect(nama(repo, "hp000002")).toBe("Budi");
    expect(spy.mock.calls).toEqual([["sesi0001", "hp000001", "Bagus"]]);
  });

  it("nama lama bebas dipakai HP lain setelah diganti", async () => {
    const { cookie } = await siapkanGanti();
    expect((await ganti(cookie, "Bagus", "hp000001")).statusCode).toBe(200);
    expect((await ganti(cookie, "Rina", "hp000002")).statusCode).toBe(200);
  });

  it("ganti ke nama yang tampak sama dengan namanya sendiri boleh (Rina -> rina)", async () => {
    const { repo, cookie } = await siapkanGanti();
    const res = await ganti(cookie, "rina");
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ device_id: "hp000001", nickname: "rina" });
    expect(nama(repo, "hp000001")).toBe("rina");
  });

  it("ganti ke nama yang persis sama dengan namanya sendiri juga 200", async () => {
    const { cookie } = await siapkanGanti();
    expect((await ganti(cookie, "Rina")).statusCode).toBe(200);
  });

  it("nama dipakai HP aktif lain: 409 nama_dipakai tanpa akhiran otomatis, nama tidak berubah, broker tidak dipanggil", async () => {
    const { repo, cookie } = await siapkanGanti();
    const spy = vi.spyOn(app.mqtt, "kirimNamaDiganti");
    for (const n of ["Budi", "budi", "BUDI", "Bu-di", "Búdi"]) {
      const res = await ganti(cookie, n);
      expect(res.statusCode, n).toBe(409);
      expect(res.json(), n).toEqual({ error: "nama_dipakai" });
    }
    expect(nama(repo, "hp000001")).toBe("Rina");
    expect(repo.namaDiSesi("sesi0001").sort()).toEqual(["Budi", "Rina", "Sim"]);
    expect(spy).not.toHaveBeenCalled();
  });

  it("nama milik perangkat virtual juga dianggap dipakai: 409", async () => {
    const { cookie } = await siapkanGanti();
    expect((await ganti(cookie, "Sim")).statusCode).toBe(409);
  });

  it("nama yang dipakai HP yang SUDAH dikeluarkan boleh dipakai", async () => {
    const { repo, cookie } = await siapkanGanti();
    repo.cabutPerangkat("hp000002", AWAL - 1);
    const res = await ganti(cookie, "Budi");
    expect(res.statusCode).toBe(200);
    expect(nama(repo, "hp000001")).toBe("Budi");
  });

  it("nama yang sama di sesi lain tidak menghalangi", async () => {
    const { cookie } = await siapkanGanti();
    expect((await ganti(cookie, "Lama")).statusCode).toBe(200);
  });

  it("nama lebar penuh dinormalkan NFKC di jawaban dan di DB", async () => {
    const { repo, cookie } = await siapkanGanti();
    const ok = await ganti(cookie, "Ｂａｇｕｓ");
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ device_id: "hp000001", nickname: "Bagus" });
    expect(nama(repo, "hp000001")).toBe("Bagus");
  });

  it("nama lebar penuh yang setelah NFKC sama dengan nama HP lain ditolak 409", async () => {
    const { repo, cookie } = await siapkanGanti();
    expect((await ganti(cookie, "Ｂｕｄｉ")).statusCode).toBe(409);
    expect(nama(repo, "hp000001")).toBe("Rina");
  });

  it("nama kasar: 400 nama_tidak_pantas, nama tidak berubah", async () => {
    const { repo, cookie } = await siapkanGanti();
    const spy = vi.spyOn(app.mqtt, "kirimNamaDiganti");
    const res = await ganti(cookie, "Anjing");
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: "nama_tidak_pantas" });
    expect(nama(repo, "hp000001")).toBe("Rina");
    expect(spy).not.toHaveBeenCalled();
  });

  describe("body tidak valid: 400 permintaan_tidak_valid", () => {
    it.each([
      ["nama terlalu pendek", { nickname: "A" }],
      ["nama terlalu panjang", { nickname: "a".repeat(21) }],
      ["karakter terlarang", { nickname: "Bu<di>" }],
      ["nickname bukan teks", { nickname: 123 }],
      ["field hilang", {}],
      ["field tambahan", { nickname: "Bagus", extra: 1 }],
    ])("%s", async (_n, payload) => {
      const { repo, cookie } = await siapkanGanti();
      const res = await minta(cookie, "PATCH", URL(), { payload });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ error: "permintaan_tidak_valid" });
      expect(nama(repo, "hp000001")).toBe("Rina");
    });

    it("tanpa body sama sekali juga 400", async () => {
      const { cookie } = await siapkanGanti();
      expect((await minta(cookie, "PATCH", URL())).statusCode).toBe(400);
    });
  });

  it("ID di path tidak sah: 400 id_tidak_valid", async () => {
    const { cookie } = await siapkanGanti();
    for (const id of ["AB", "x".repeat(17), "hp-1"]) {
      const res = await ganti(cookie, "Bagus", id);
      expect(res.statusCode, id).toBe(400);
      expect(res.json(), id).toEqual({ error: "id_tidak_valid" });
    }
  });

  it("perangkat tidak ada dan perangkat virtual dijawab 404 perangkat_tidak_ditemukan yang sama", async () => {
    const { repo, cookie } = await siapkanGanti();
    const spy = vi.spyOn(app.mqtt, "kirimNamaDiganti");
    const badan: string[] = [];
    for (const id of ["tidakada1", "virt0001"]) {
      const res = await ganti(cookie, "Bagus", id);
      expect(res.statusCode, id).toBe(404);
      expect(res.json(), id).toEqual({ error: "perangkat_tidak_ditemukan" });
      badan.push(res.body);
    }
    expect(new Set(badan).size).toBe(1);
    expect(nama(repo, "virt0001")).toBe("Sim");
    expect(spy).not.toHaveBeenCalled();
  });

  it("sesi sudah selesai: 409 sesi_sudah_selesai, nama tidak berubah", async () => {
    const { repo, cookie } = await siapkanGanti();
    const spy = vi.spyOn(app.mqtt, "kirimNamaDiganti");
    repo.akhiriSesi("sesi0001", AWAL + 1);
    const res = await ganti(cookie, "Bagus");
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "sesi_sudah_selesai" });
    expect(nama(repo, "hp000001")).toBe("Rina");
    expect(spy).not.toHaveBeenCalled();
    // HP di sesi yang sudah lama selesai juga sama
    expect((await ganti(cookie, "Bagus", "lain0001")).json()).toEqual({ error: "sesi_sudah_selesai" });
  });

  it("HP yang sudah dikeluarkan: 409 sudah_dikeluarkan, nama tidak berubah", async () => {
    const { repo, cookie } = await siapkanGanti();
    const spy = vi.spyOn(app.mqtt, "kirimNamaDiganti");
    repo.cabutPerangkat("hp000001", AWAL - 1);
    const res = await ganti(cookie, "Bagus");
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "sudah_dikeluarkan" });
    expect(nama(repo, "hp000001")).toBe("Rina");
    expect(spy).not.toHaveBeenCalled();
  });

  it("HP dicabut di antara cek dan tulis (balapan): gantiNama false dijawab 409 sudah_dikeluarkan", async () => {
    const { cookie } = await siapkanGanti({ ubahRepo: (r) => ({ ...r, gantiNama: () => false }) });
    const spy = vi.spyOn(app.mqtt, "kirimNamaDiganti");
    const res = await ganti(cookie, "Bagus");
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "sudah_dikeluarkan" });
    expect(spy).not.toHaveBeenCalled();
  });

  it("indeks UNIQUE kerangka di DB tetap menjaga bila cek awal terlewat: 409 nama_dipakai", async () => {
    const { repo, cookie } = await siapkanGanti({ ubahRepo: (r) => ({ ...r, kerangkaDipakaiSelain: () => false }) });
    const spy = vi.spyOn(app.mqtt, "kirimNamaDiganti");
    const res = await ganti(cookie, "Budi");
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "nama_dipakai" });
    expect(nama(repo, "hp000001")).toBe("Rina");
    expect(spy).not.toHaveBeenCalled();
  });

  it("galat database lain tidak disamarkan jadi 409 (jawaban 500)", async () => {
    const { cookie } = await siapkanGanti({
      ubahRepo: (r) => ({
        ...r,
        gantiNama: () => {
          throw new Error("disk penuh (tiruan)");
        },
      }),
    });
    expect((await ganti(cookie, "Bagus")).statusCode).toBe(500);
  });

  it("review 3.8d Rendah 1: galat UNIQUE dari indeks lain (bukan nama_kerangka) tetap 500", async () => {
    const { cookie } = await siapkanGanti({
      ubahRepo: (r) => ({
        ...r,
        gantiNama: () => {
          throw Object.assign(new Error("UNIQUE constraint failed: perangkat.token_hash"), {
            code: "SQLITE_CONSTRAINT_UNIQUE",
          });
        },
      }),
    });
    expect((await ganti(cookie, "Bagus")).statusCode).toBe(500);
  });

  describe("urutan pemeriksaan", () => {
    it("ID path tidak sah didahulukan dari body tidak valid", async () => {
      const { cookie } = await siapkanGanti();
      expect((await ganti(cookie, 123, "AB")).json()).toEqual({ error: "id_tidak_valid" });
    });

    it("body tidak valid didahulukan dari perangkat tidak ada (400, bukan 404)", async () => {
      const { cookie } = await siapkanGanti();
      expect((await ganti(cookie, "A", "tidakada1")).statusCode).toBe(400);
    });

    it("perangkat virtual didahulukan dari sesi selesai (404, bukan 409)", async () => {
      const { repo, cookie } = await siapkanGanti();
      repo.akhiriSesi("sesi0001", AWAL + 1);
      expect((await ganti(cookie, "Bagus", "virt0001")).statusCode).toBe(404);
    });

    it("sesi selesai didahulukan dari sudah dikeluarkan", async () => {
      const { repo, cookie } = await siapkanGanti();
      repo.cabutPerangkat("hp000001", AWAL - 1);
      repo.akhiriSesi("sesi0001", AWAL + 1);
      expect((await ganti(cookie, "Bagus")).json()).toEqual({ error: "sesi_sudah_selesai" });
    });

    it("sudah dikeluarkan didahulukan dari nama kasar", async () => {
      const { repo, cookie } = await siapkanGanti();
      repo.cabutPerangkat("hp000001", AWAL - 1);
      expect((await ganti(cookie, "Anjing")).json()).toEqual({ error: "sudah_dikeluarkan" });
    });

    it("nama kasar didahulukan dari nama dipakai", async () => {
      const { repo, cookie } = await siapkanGanti();
      repo.tambahPerangkat(hpBaru("hp000003", "Anjing"));
      expect((await ganti(cookie, "Anjing")).json()).toMatchObject({ error: "nama_tidak_pantas" });
    });
  });

  describe("galat MQTT", () => {
    it("galat kirimNamaDiganti dicatat ke log dan jawaban tetap 200; nama sudah berubah", async () => {
      const { log, logger } = penampung();
      const { repo, cookie } = await siapkanGanti({ logger });
      vi.spyOn(app.mqtt, "kirimNamaDiganti").mockImplementation(() => {
        throw new Error("mqtt rusak (tiruan)");
      });
      const res = await ganti(cookie, "Bagus");
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ device_id: "hp000001", nickname: "Bagus" });
      expect(nama(repo, "hp000001")).toBe("Bagus");
      const baris = log.join("").split("\n").filter((l) => l.includes("kirim nama_diganti gagal"));
      expect(baris).toHaveLength(1);
      expect(baris[0]).toContain("mqtt rusak (tiruan)");
    });
  });

  describe("tanpa peristiwa (K13)", () => {
    it("ganti nama berhasil maupun ditolak tidak menambah baris peristiwa", async () => {
      const { repo, cookie } = await siapkanGanti();
      const sebelum = repo.peristiwaTerbaru("sesi0001", 100).length;
      expect((await ganti(cookie, "Bagus")).statusCode).toBe(200);
      expect((await ganti(cookie, "Budi", "hp000001")).statusCode).toBe(409);
      expect((await ganti(cookie, "Anjing")).statusCode).toBe(400);
      expect(repo.peristiwaTerbaru("sesi0001", 100)).toHaveLength(sebelum);
      expect(repo.peristiwaTerbaru("sesi0002", 100)).toHaveLength(0);
    });
  });

  describe("jawaban galat tidak menggemakan nickname (B2)", () => {
    it("400, 409, dan 404 tidak memuat teks yang dikirim", async () => {
      const { repo, cookie } = await siapkanGanti();
      const spidol = "QzXjMarkerUnik";
      repo.tambahPerangkat(hpBaru("hp000003", spidol));
      const kiriman: [string, string][] = [
        [`${spidol}<>`, "hp000001"], // 400 skema
        [spidol, "hp000001"], // 409 nama_dipakai oleh HP lain
        [spidol, "tidakada1"], // 404
      ];
      for (const [n, id] of kiriman) {
        const res = await ganti(cookie, n, id);
        expect(res.statusCode).toBeGreaterThanOrEqual(400);
        expect(res.body, n).not.toContain(spidol);
      }
    });
  });
});

describe("POST/DELETE /api/dosen/sesi/:id/virtual (3.9a)", () => {
  const URL = (id = "sesi0001") => `/api/dosen/sesi/${id}/virtual`;

  /** Sesi aktif sesi0001 dengan satu HP "hp000001"; sesi lama sesi0002 (selesai). */
  async function siapkanVirtual(opsi: Opsi = {}) {
    const s = siapkan(opsi);
    const cookie = await loginBerhasil();
    s.repo.buatSesi({ id: "sesi0002", kode: "XYZ789", judul: "Lama", dibuat_pada: AWAL - 10 });
    s.repo.akhiriSesi("sesi0002", AWAL - 5);
    s.repo.buatSesi({ id: "sesi0001", kode: "ABC234", judul: "Kelas", dibuat_pada: AWAL });
    s.repo.tambahPerangkat({
      id: "hp000001",
      sesi_id: "sesi0001",
      nama_panggilan: "Rina",
      jenis: "hp",
      platform: "android",
      token_hash: "h",
      bergabung_pada: AWAL,
    });
    jamVirtual = s.jam;
    return { ...s, cookie };
  }
  /** Jam aplikasi uji; buat/hapus memajukannya 1 dtk lebih dulu supaya ember R2 (1×/dtk per sesi) tidak ikut menolak. */
  let jamVirtual: { t: number } = { t: AWAL };
  const majuSedetik = () => {
    jamVirtual.t += 1000;
  };
  const buat = (cookie: string | null, count: unknown, url = URL(), origin?: string | null) => {
    majuSedetik();
    return minta(cookie, "POST", url, { payload: { count }, ...(origin === undefined ? {} : { origin }) });
  };
  const hapus = (cookie: string | null, url = URL(), origin?: string | null) => {
    majuSedetik();
    return minta(cookie, "DELETE", url, origin === undefined ? {} : { origin });
  };
  const virtualSesi = (repo: Repositori, sesi = "sesi0001") =>
    repo.daftarPerangkatSesi(sesi).filter((p) => p.jenis === "virtual");

  it("201: membuat perangkat virtual sim-0001… tanpa token sah, satu peristiwa gabung ringkas", async () => {
    const { repo, cookie } = await siapkanVirtual();
    const res = await buat(cookie, 3);
    expect(res.statusCode).toBe(201);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.json()).toEqual({ created: 3, total: 3 });
    const v = virtualSesi(repo);
    expect(v.map((p) => p.nama_panggilan)).toEqual(["sim-0001", "sim-0002", "sim-0003"]);
    for (const p of v) {
      expect(p).toMatchObject({ jenis: "virtual", platform: "sim", status: "offline", dicabut_pada: null, bergabung_pada: jamVirtual.t });
      expect(p.token_hash).not.toMatch(/^[0-9a-f]{64}$/);
      expect(p.nama_kerangka).toBe(`virtual:${p.id}`);
    }
    const gabung = repo.peristiwaTerbaru("sesi0001", 100).filter((e) => e.jenis === "gabung");
    expect(gabung).toHaveLength(1);
    expect(gabung[0]!.perangkat_id).toBeNull();
    expect(JSON.parse(gabung[0]!.detail!)).toEqual({ jenis: "virtual", jumlah: 3 });
  });

  it("nomor nama melanjutkan baris lama (juga yang sudah dihapus)", async () => {
    const { repo, cookie } = await siapkanVirtual();
    await buat(cookie, 2);
    await hapus(cookie);
    const res = await buat(cookie, 2);
    expect(res.json()).toEqual({ created: 2, total: 2 });
    const aktif = virtualSesi(repo).filter((p) => p.dicabut_pada === null);
    expect(aktif.map((p) => p.nama_panggilan)).toEqual(["sim-0003", "sim-0004"]);
  });

  it("batas 1000 aktif: 409 batas_virtual dan tidak ada yang dibuat sebagian", async () => {
    const { repo, cookie } = await siapkanVirtual();
    expect((await buat(cookie, 1000)).json()).toEqual({ created: 1000, total: 1000 });
    const res = await buat(cookie, 1);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "batas_virtual" });
    expect(virtualSesi(repo)).toHaveLength(1000);
  });

  it("batas 3000 baris termasuk yang dihapus: 409 batas_virtual", async () => {
    const { repo, cookie } = await siapkanVirtual();
    for (let i = 0; i < 3; i++) {
      expect((await buat(cookie, 1000)).statusCode).toBe(201);
      expect((await hapus(cookie)).json()).toEqual({ removed: 1000 });
    }
    const res = await buat(cookie, 1);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "batas_virtual" });
    expect(virtualSesi(repo)).toHaveLength(3000);
  });

  it("count tidak sah: 400 permintaan_tidak_valid", async () => {
    const { repo, cookie } = await siapkanVirtual();
    for (const count of [0, -1, 1001, 1.5, "3", null]) {
      const res = await buat(cookie, count);
      expect(res.statusCode, String(count)).toBe(400);
      expect(res.json().error).toBe("permintaan_tidak_valid");
    }
    const ekstra = await minta(cookie, "POST", URL(), { payload: { count: 1, jenis: "hp" } });
    expect(ekstra.statusCode).toBe(400);
    expect(virtualSesi(repo)).toHaveLength(0);
  });

  it("sesi selesai 409, sesi tidak ada 404, ID tidak sah 400", async () => {
    const { repo, cookie } = await siapkanVirtual();
    expect((await buat(cookie, 1, URL("sesi0002"))).json()).toEqual({ error: "sesi_sudah_selesai" });
    expect((await hapus(cookie, URL("sesi0002"))).json()).toEqual({ error: "sesi_sudah_selesai" });
    expect((await buat(cookie, 1, URL("tidakada1"))).statusCode).toBe(404);
    expect((await hapus(cookie, URL("tidakada1"))).statusCode).toBe(404);
    expect((await buat(cookie, 1, URL("HURUF-BESAR"))).statusCode).toBe(400);
    expect(virtualSesi(repo, "sesi0002")).toHaveLength(0);
  });

  it("tanpa cookie 401 dan tanpa Origin 403, untuk POST dan DELETE", async () => {
    const { repo, cookie } = await siapkanVirtual();
    expect((await buat(null, 1)).statusCode).toBe(401);
    expect((await buat(cookie, 1, URL(), null)).statusCode).toBe(403);
    expect((await hapus(null)).statusCode).toBe(401);
    expect((await hapus(cookie, URL(), null)).statusCode).toBe(403);
    expect(virtualSesi(repo)).toHaveLength(0);
  });

  it("DELETE: semua virtual aktif dicabut, HP tidak tersentuh, satu peristiwa ringkas, ingest diberi tahu", async () => {
    const { repo, cookie } = await siapkanVirtual();
    await buat(cookie, 3);
    const ids = repo.idVirtualAktif("sesi0001");
    const spy = vi.spyOn(app.mqtt, "lupakanVirtual");
    const res = await hapus(cookie);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ removed: 3 });
    expect(spy).toHaveBeenCalledWith(ids);
    expect(virtualSesi(repo).every((p) => p.dicabut_pada === jamVirtual.t && p.status === "offline")).toBe(true);
    expect(repo.ambilPerangkat("hp000001")!.dicabut_pada).toBeNull();
    const ev = repo.peristiwaTerbaru("sesi0001", 100).filter((e) => e.jenis === "dikeluarkan");
    expect(ev).toHaveLength(1);
    expect(ev[0]!.perangkat_id).toBeNull();
    expect(JSON.parse(ev[0]!.detail!)).toEqual({ jenis: "virtual", jumlah: 3 });
    // Kedua kali: tidak ada yang dihapus, tidak ada peristiwa baru.
    expect((await hapus(cookie)).json()).toEqual({ removed: 0 });
    expect(repo.peristiwaTerbaru("sesi0001", 100).filter((e) => e.jenis === "dikeluarkan")).toHaveLength(1);
  });

  it("DELETE: galat lupakanVirtual hanya dicatat, jawaban tetap 200", async () => {
    const { repo, cookie } = await siapkanVirtual();
    await buat(cookie, 2);
    vi.spyOn(app.mqtt, "lupakanVirtual").mockImplementation(() => {
      throw new Error("ingest rusak (tiruan)");
    });
    const res = await hapus(cookie);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ removed: 2 });
    expect(repo.idVirtualAktif("sesi0001")).toEqual([]);
  });

  it("nama HP 'sim-0001' tidak bentrok dengan perangkat virtual", async () => {
    const { repo, cookie } = await siapkanVirtual();
    repo.tambahPerangkat({
      id: "hp000002",
      sesi_id: "sesi0001",
      nama_panggilan: "sim-0001",
      jenis: "hp",
      platform: "ios",
      token_hash: "h",
      bergabung_pada: AWAL,
    });
    expect((await buat(cookie, 1)).statusCode).toBe(201);
  });

  // ---- tambahan QA: batas, urutan cek, isolasi antarsesi ----
  const idv = (awal: number, n: number) =>
    Array.from({ length: n }, (_, i) => `v${String(awal + i).padStart(7, "0")}`);
  /** Isi `baris` baris virtual langsung lewat repo; `hapusSemua` mencabut semuanya. */
  const isiVirtual = (repo: Repositori, sesi: string, baris: number, hapusSemua: boolean) => {
    repo.tambahVirtual(sesi, idv(1, baris), "virtual", AWAL);
    if (hapusSemua) repo.hapusVirtual(sesi, AWAL);
  };

  describe("batas aktif 1000 dan batas baris 3000", () => {
    it("999 aktif + 1 = tepat 1000: 201 dengan total 1000", async () => {
      const { repo, cookie } = await siapkanVirtual();
      isiVirtual(repo, "sesi0001", 999, false);
      const res = await buat(cookie, 1);
      expect(res.statusCode).toBe(201);
      expect(res.json()).toEqual({ created: 1, total: 1000 });
    });

    it("999 aktif + 2 = 1001: 409 batas_virtual dan jumlah baris tidak berubah", async () => {
      const { repo, cookie } = await siapkanVirtual();
      isiVirtual(repo, "sesi0001", 999, false);
      const res = await buat(cookie, 2);
      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual({ error: "batas_virtual" });
      expect(repo.hitungPerangkat("sesi0001", "virtual")).toBe(999);
      expect(repo.peristiwaTerbaru("sesi0001", 100).filter((e) => e.jenis === "gabung")).toHaveLength(1);
    });

    it("batas karena jumlah baris walau yang aktif sedikit: 2001 baris lama + 1000 baru ditolak", async () => {
      const { repo, cookie } = await siapkanVirtual();
      isiVirtual(repo, "sesi0001", 2001, true);
      expect(repo.hitungPerangkatAktif("sesi0001", "virtual")).toBe(0);
      const res = await buat(cookie, 1000);
      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual({ error: "batas_virtual" });
      expect(repo.hitungPerangkat("sesi0001", "virtual")).toBe(2001);
    });

    it("tepat 3000 baris diizinkan (2000 lama + 1000 baru), baris ke-3001 ditolak", async () => {
      const { repo, cookie } = await siapkanVirtual();
      isiVirtual(repo, "sesi0001", 2000, true);
      expect((await buat(cookie, 1000)).statusCode).toBe(201);
      expect(repo.hitungPerangkat("sesi0001", "virtual")).toBe(3000);
      await hapus(cookie);
      const res = await buat(cookie, 1);
      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual({ error: "batas_virtual" });
      expect(repo.hitungPerangkat("sesi0001", "virtual")).toBe(3000);
    });

    it("batas baris hanya dihitung per sesi: baris sesi lama tidak ikut", async () => {
      const { repo, cookie } = await siapkanVirtual();
      isiVirtual(repo, "sesi0002", 3000, true);
      expect((await buat(cookie, 1000)).statusCode).toBe(201);
    });
  });

  describe("urutan pemeriksaan", () => {
    it("body tidak sah di sesi yang sudah selesai: 400 (isi diperiksa sebelum status sesi)", async () => {
      const { cookie } = await siapkanVirtual();
      const res = await buat(cookie, 0, URL("sesi0002"));
      expect(res.statusCode).toBe(400);
    });

    it("sesi selesai dengan count melewati batas: 409 sesi_sudah_selesai, bukan batas_virtual", async () => {
      const { cookie } = await siapkanVirtual();
      const res = await buat(cookie, 1000, URL("sesi0002"));
      expect(res.json()).toEqual({ error: "sesi_sudah_selesai" });
    });
  });

  describe("keluarkan tunggal: urutan cek terhadap perangkat virtual dan sesi selesai", () => {
    const keluarkan = (cookie: string, id: string) =>
      minta(cookie, "POST", `/api/dosen/perangkat/${id}/keluarkan`);

    it("virtual dari sesi yang sudah selesai: 404 perangkat_tidak_ditemukan, bukan 409", async () => {
      const { repo, cookie } = await siapkanVirtual();
      repo.tambahVirtual("sesi0002", ["virt0002"], "virtual", AWAL);
      const res = await keluarkan(cookie, "virt0002");
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: "perangkat_tidak_ditemukan" });
      expect(repo.ambilPerangkat("virt0002")!.dicabut_pada).toBeNull();
    });

    it("virtual aktif di sesi aktif: 404 dan tidak dicabut, tidak memutus MQTT", async () => {
      const { repo, cookie } = await siapkanVirtual();
      await buat(cookie, 1);
      const id = repo.idVirtualAktif("sesi0001")[0]!;
      const spy = vi.spyOn(app.mqtt, "keluarkanPerangkat");
      const res = await keluarkan(cookie, id);
      expect(res.statusCode).toBe(404);
      expect(repo.ambilPerangkat(id)!.dicabut_pada).toBeNull();
      expect(spy).not.toHaveBeenCalled();
    });

    it("virtual yang sudah dihapus: tetap 404 (bukan 409 sudah_dikeluarkan)", async () => {
      const { repo, cookie } = await siapkanVirtual();
      await buat(cookie, 1);
      const id = repo.idVirtualAktif("sesi0001")[0]!;
      await hapus(cookie);
      const res = await keluarkan(cookie, id);
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: "perangkat_tidak_ditemukan" });
    });

    it("HP sesi selesai yang sudah dicabut: 409 sesi_sudah_selesai (bukan sudah_dikeluarkan)", async () => {
      const { repo, cookie } = await siapkanVirtual();
      repo.tambahPerangkat({
        id: "lain0001",
        sesi_id: "sesi0002",
        nama_panggilan: "Lama",
        jenis: "hp",
        platform: "android",
        token_hash: "h",
        bergabung_pada: AWAL - 8,
      });
      repo.cabutPerangkat("lain0001", AWAL - 7);
      const res = await keluarkan(cookie, "lain0001");
      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual({ error: "sesi_sudah_selesai" });
    });

    it("HP sesi aktif yang sudah dicabut: 409 sudah_dikeluarkan", async () => {
      const { repo, cookie } = await siapkanVirtual();
      repo.cabutPerangkat("hp000001", AWAL);
      const res = await keluarkan(cookie, "hp000001");
      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual({ error: "sudah_dikeluarkan" });
    });
  });

  describe("perangkat virtual tidak mengganggu HP", () => {
    it("1000 virtual aktif tidak menghabiskan kuota HP: HP masih bisa join", async () => {
      const { repo, cookie } = await siapkanVirtual();
      expect((await buat(cookie, 1000)).statusCode).toBe(201);
      const res = await app.inject({
        method: "POST",
        url: "/api/join",
        remoteAddress: "127.0.0.1",
        payload: { code: "ABC234", nickname: "Siti", platform: "android" },
      });
      expect(res.statusCode).toBe(201);
      expect(repo.hitungPerangkatAktif("sesi0001", "hp")).toBe(2);
      expect(repo.hitungPerangkat("sesi0001", "hp")).toBe(2);
    });

    it("POST dan DELETE virtual tidak menyentuh status atau pencabutan HP", async () => {
      const { repo, cookie } = await siapkanVirtual();
      repo.perbaruiStatusPerangkat("hp000001", "online", AWAL);
      await buat(cookie, 2);
      await hapus(cookie);
      const hp = repo.ambilPerangkat("hp000001")!;
      expect(hp.status).toBe("online");
      expect(hp.dicabut_pada).toBeNull();
    });
  });

  describe("isolasi antarsesi", () => {
    it("DELETE sesi aktif tidak menyentuh virtual milik sesi lain, dan lupakanVirtual hanya menerima ID sendiri", async () => {
      const { repo, cookie } = await siapkanVirtual();
      repo.tambahVirtual("sesi0002", ["lama0001"], "virtual", AWAL - 6);
      await buat(cookie, 2);
      const milikSendiri = repo.idVirtualAktif("sesi0001");
      const spy = vi.spyOn(app.mqtt, "lupakanVirtual");
      const res = await hapus(cookie);
      expect(res.json()).toEqual({ removed: 2 });
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy).toHaveBeenCalledWith(milikSendiri);
      expect(repo.ambilPerangkat("lama0001")!.dicabut_pada).toBeNull();
      expect(repo.peristiwaTerbaru("sesi0002", 100).filter((e) => e.jenis === "dikeluarkan")).toHaveLength(0);
    });

    it("DELETE pada sesi selesai ditolak 409 dan virtual sesi itu tetap utuh", async () => {
      const { repo, cookie } = await siapkanVirtual();
      repo.tambahVirtual("sesi0002", ["lama0001"], "virtual", AWAL - 6);
      const spy = vi.spyOn(app.mqtt, "lupakanVirtual");
      const res = await hapus(cookie, URL("sesi0002"));
      expect(res.statusCode).toBe(409);
      expect(repo.ambilPerangkat("lama0001")!.dicabut_pada).toBeNull();
      expect(spy).not.toHaveBeenCalled();
    });

    it("jumlah 'total' hanya menghitung virtual aktif sesi ini, bukan HP atau sesi lain", async () => {
      const { repo, cookie } = await siapkanVirtual();
      repo.tambahVirtual("sesi0002", ["lama0001", "lama0002"], "virtual", AWAL - 6);
      expect((await buat(cookie, 2)).json()).toEqual({ created: 2, total: 2 });
      expect((await buat(cookie, 3)).json()).toEqual({ created: 3, total: 5 });
    });
  });
  describe("batas laju 1×/detik per sesi (review 3.9a, R2)", () => {
    it("POST kedua dalam detik yang sama: 429 terlalu_sering + Retry-After; tidak ada yang dibuat", async () => {
      const { repo, cookie } = await siapkanVirtual();
      expect((await buat(cookie, 2)).statusCode).toBe(201);
      const res = await minta(cookie, "POST", URL(), { payload: { count: 2 } });
      expect(res.statusCode).toBe(429);
      expect(res.json()).toEqual({ error: "terlalu_sering" });
      expect(Number(res.headers["retry-after"])).toBeGreaterThanOrEqual(1);
      expect(virtualSesi(repo)).toHaveLength(2);
    });

    it("POST dan DELETE berbagi satu ember: DELETE langsung setelah POST ditolak 429, virtual tetap ada", async () => {
      const { repo, cookie } = await siapkanVirtual();
      await buat(cookie, 2);
      const res = await minta(cookie, "DELETE", URL());
      expect(res.statusCode).toBe(429);
      expect(repo.idVirtualAktif("sesi0001")).toHaveLength(2);
      majuSedetik();
      expect((await minta(cookie, "DELETE", URL())).json()).toEqual({ removed: 2 });
    });

    it("permintaan yang salah (400/409/404) tidak memakan jatah", async () => {
      const { cookie } = await siapkanVirtual();
      expect((await minta(cookie, "POST", URL(), { payload: { count: 0 } })).statusCode).toBe(400);
      expect((await minta(cookie, "POST", URL(), { payload: { count: 1001 } })).statusCode).toBe(400);
      expect((await minta(cookie, "POST", URL("sesi0002"), { payload: { count: 1 } })).statusCode).toBe(409);
      expect((await minta(cookie, "POST", URL("tidakada1"), { payload: { count: 1 } })).statusCode).toBe(404);
      expect((await minta(cookie, "POST", URL(), { payload: { count: 1 } })).statusCode).toBe(201);
    });

    it("batas_virtual (409) tidak memakan jatah", async () => {
      const { cookie } = await siapkanVirtual();
      expect((await buat(cookie, 1000)).statusCode).toBe(201);
      majuSedetik();
      expect((await minta(cookie, "POST", URL(), { payload: { count: 1 } })).statusCode).toBe(409);
      expect((await minta(cookie, "DELETE", URL())).json()).toEqual({ removed: 1000 });
    });

    it("ember per sesi: sesi baru tidak terkena jatah sesi lama di detik yang sama", async () => {
      const { repo, cookie } = await siapkanVirtual();
      await buat(cookie, 1);
      // Hanya boleh ada satu sesi aktif (migrasi 004): akhiri sesi0001 lalu buka sesi0003 tanpa memajukan jam.
      repo.akhiriSesi("sesi0001", jamVirtual.t);
      repo.buatSesi({ id: "sesi0003", kode: "DEF567", judul: "Baru", dibuat_pada: jamVirtual.t });
      const res = await minta(cookie, "POST", URL("sesi0003"), { payload: { count: 1 } });
      expect(res.statusCode).toBe(201);
      expect(repo.idVirtualAktif("sesi0003")).toHaveLength(1);
    });
  });

  describe("nama HP yang tampak virtual ditolak (review 3.9a, R1)", () => {
    it("join dengan nama 'sim-0007': 400 nama_tidak_pantas", async () => {
      const { repo } = await siapkanVirtual();
      const res = await app.inject({
        method: "POST",
        url: "/api/join",
        remoteAddress: "127.0.0.1",
        payload: { code: "ABC234", nickname: "sim-0007", platform: "android" },
      });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ error: "nama_tidak_pantas" });
      expect(repo.daftarPerangkatSesi("sesi0001").filter((p) => p.jenis === "hp")).toHaveLength(1);
    });

    it("ganti nama HP ke 'Sim 12': 400 nama_tidak_pantas, nama lama tetap", async () => {
      const { repo, cookie } = await siapkanVirtual();
      const res = await minta(cookie, "PATCH", "/api/dosen/perangkat/hp000001", { payload: { nickname: "Sim 12" } });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({ error: "nama_tidak_pantas" });
      expect(repo.ambilPerangkat("hp000001")!.nama_panggilan).toBe("Rina");
    });
  });
});

describe("GET /api/dosen/sesi/:id/riwayat (3.9c, P5)", () => {
  const urlRiwayat = (id: string, kueri = "") => `/api/dosen/sesi/${id}/riwayat${kueri}`;
  let nomorSeq = 0;
  const jendelaUji = (sesiId: string, perangkatId: string, diterima: number, o: Record<string, unknown> = {}) => ({
    sesi_id: sesiId, perangkat_id: perangkatId, seq: ++nomorSeq, ts_perangkat: 1, diterima_pada: diterima,
    aktivitas: "jalan" as const, keyakinan: 0.9, langkah: 4, lompatan: 0, mag_rata: 10, mag_std: 1,
    frek_dominan: 2, puncak_g: 1.5, min_g: 0.6, baterai: 0.8, bytes_mentah: 3000, bytes_terkirim: 300, latensi_ms: 50,
    ...o,
  });
  const hp = (sesiId: string, id: string, nama: string) => ({
    id, sesi_id: sesiId, nama_panggilan: nama, jenis: "hp" as const, platform: "android" as const,
    token_hash: "x".repeat(64), bergabung_pada: AWAL,
  });
  const siapkanRiwayat = async () => {
    const s = siapkan();
    const cookie = await loginBerhasil();
    const sesi = (await buatSesi(cookie)).json() as { id: string };
    s.repo.tambahPerangkat(hp(sesi.id, "hpbudi000001", "Budi"));
    s.repo.tambahPerangkat(hp(sesi.id, "hprina000001", "Rina"));
    return { ...s, cookie, sesi };
  };

  it("belum login → 401", async () => {
    const { sesi } = await siapkanRiwayat();
    const res = await minta(null, "GET", urlRiwayat(sesi.id));
    expect(res.statusCode).toBe(401);
  });

  it("sesi baru tanpa data: 200, satu kotak kosong, bawaan bucket_s 60, sesuai skema", async () => {
    const { cookie, sesi } = await siapkanRiwayat();
    const res = await minta(cookie, "GET", urlRiwayat(sesi.id));
    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    const j = res.json();
    expect(skemaRiwayatJawaban.safeParse(j).success).toBe(true);
    expect(j).toMatchObject({ session_id: sesi.id, status: "aktif", bucket_s: 60, start: AWAL, end: AWAL, challenges: [] });
    expect(j.buckets).toHaveLength(1);
    expect(j.buckets[0].msgs).toBe(0);
  });

  it("mengelompokkan jendela HP per kotak; kotak kosong ikut; tanpa nama atau ID perangkat", async () => {
    const { cookie, sesi, repo, jam } = await siapkanRiwayat();
    repo.sisipkanBanyakJendela([
      jendelaUji(sesi.id, "hpbudi000001", AWAL + 1000),
      jendelaUji(sesi.id, "hprina000001", AWAL + 2000, { aktivitas: "lompat", langkah: 0, lompatan: 2, latensi_ms: 70 }),
      jendelaUji(sesi.id, "hpbudi000001", AWAL + 125_000, { aktivitas: "diam", langkah: 0, latensi_ms: null }),
    ]);
    jam.t = AWAL + 150_000;
    const res = await minta(cookie, "GET", urlRiwayat(sesi.id, "?bucket_s=60"));
    expect(res.statusCode).toBe(200);
    const j = res.json();
    expect(skemaRiwayatJawaban.safeParse(j).success).toBe(true);
    expect(j.end).toBe(AWAL + 150_000);
    expect(j.buckets.map((b: { t_s: number }) => b.t_s)).toEqual([0, 60, 120]);
    expect(j.buckets[0]).toEqual({
      t_s: 0,
      activities: { diam: 0, jalan: 1, lari: 0, lompat: 1, tidak_diketahui: 0 },
      devices: 2, steps: 4, jumps: 2, msgs: 2, bytes_raw: 6000, bytes_sent: 600, latency_ms_avg: 60,
    });
    expect(j.buckets[1].msgs).toBe(0);
    expect(j.buckets[2]).toMatchObject({ activities: { diam: 1 }, devices: 1, latency_ms_avg: null });
    expect(res.body).not.toMatch(/Budi|Rina|hpbudi|hprina|baterai|battery/);
  });

  it("HP yang dikeluarkan dan perangkat virtual tidak ikut", async () => {
    const { cookie, sesi, repo, jam } = await siapkanRiwayat();
    repo.tambahVirtual(sesi.id, ["virt00000001"], "virtual", AWAL);
    repo.sisipkanBanyakJendela([
      jendelaUji(sesi.id, "hpbudi000001", AWAL + 1000),
      jendelaUji(sesi.id, "hprina000001", AWAL + 1000),
      jendelaUji(sesi.id, "virt00000001", AWAL + 1000),
    ]);
    repo.cabutPerangkat("hprina000001", AWAL + 5000);
    jam.t = AWAL + 10_000;
    const j = (await minta(cookie, "GET", urlRiwayat(sesi.id))).json();
    expect(j.buckets[0]).toMatchObject({ devices: 1, msgs: 1, steps: 4 });
  });

  it("sesi selesai: end = selesai_pada walau jam terus berjalan", async () => {
    const { cookie, sesi, jam } = await siapkanRiwayat();
    jam.t = AWAL + 90_000;
    expect((await minta(cookie, "POST", `/api/dosen/sesi/${sesi.id}/akhiri`)).statusCode).toBe(200);
    jam.t = AWAL + 2 * 3600_000; // masih di dalam masa login 8 jam
    const res = await minta(cookie, "GET", urlRiwayat(sesi.id, "?bucket_s=30"));
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: "selesai", end: AWAL + 90_000, bucket_s: 30 });
    expect(res.json().buckets).toHaveLength(3);
  });

  it("penanda tantangan ikut, termasuk yang batal", async () => {
    const { cookie, sesi, jam } = await siapkanRiwayat();
    jam.t = AWAL + 30_000;
    const url = `/api/dosen/sesi/${sesi.id}/tantangan`;
    const t = (await minta(cookie, "POST", url, { payload: { action: "mulai", kind: "lompat_n", target: 20, duration_s: 60 } })).json();
    jam.t += 5000;
    expect((await minta(cookie, "POST", url, { payload: { action: "batal" } })).statusCode).toBe(204);
    const j = (await minta(cookie, "GET", urlRiwayat(sesi.id))).json();
    expect(skemaRiwayatJawaban.safeParse(j).success).toBe(true);
    expect(j.challenges).toEqual([
      { id: t.id, kind: "lompat_n", target: 20, start_s: 30, end_s: 35, status: "batal", success: null },
    ]);
  });

  it("bucket_s tidak sah → 400 bucket_tidak_valid", async () => {
    const { cookie, sesi } = await siapkanRiwayat();
    for (const q of ["?bucket_s=15", "?bucket_s=", "?bucket_s=abc", "?bucket_s=060", "?bucket_s=60&bucket_s=10", "?bucket_s=1e1"]) {
      const res = await minta(cookie, "GET", urlRiwayat(sesi.id, q));
      expect(res.statusCode, q).toBe(400);
      expect(res.json(), q).toEqual({ error: "bucket_tidak_valid" });
    }
  });

  it("parameter lain → 400 permintaan_tidak_valid tanpa menggemakan nilai", async () => {
    const { cookie, sesi } = await siapkanRiwayat();
    const res = await minta(cookie, "GET", urlRiwayat(sesi.id, "?dari=%3Cscript%3E"));
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("permintaan_tidak_valid");
    expect(res.body).not.toContain("script");
  });

  it("lebih dari MAKS_KOTAK_RIWAYAT kotak → 400 terlalu_banyak_kotak; tepat batas → 200", async () => {
    const { cookie, sesi, jam } = await siapkanRiwayat();
    jam.t = AWAL + MAKS_KOTAK_RIWAYAT * 10_000;
    const ok = await minta(cookie, "GET", urlRiwayat(sesi.id, "?bucket_s=10"));
    expect(ok.statusCode).toBe(200);
    expect(ok.json().buckets).toHaveLength(MAKS_KOTAK_RIWAYAT);
    jam.t += 1;
    const res = await minta(cookie, "GET", urlRiwayat(sesi.id, "?bucket_s=10"));
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "terlalu_banyak_kotak" });
    // kotak lebih lebar untuk rentang yang sama tetap boleh
    expect((await minta(cookie, "GET", urlRiwayat(sesi.id, "?bucket_s=30"))).statusCode).toBe(200);
  });

  it("ID sesi tidak sah → 400; sesi tidak ada → 404", async () => {
    const { cookie } = await siapkanRiwayat();
    expect((await minta(cookie, "GET", urlRiwayat("BUKAN-ID"))).json()).toEqual({ error: "id_tidak_valid" });
    const res = await minta(cookie, "GET", urlRiwayat("tidakada0001"));
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: "sesi_tidak_ditemukan" });
  });

  // --- opsi A: kotak stabil disimpan di memori ---
  /** Isi 10 menit pertama: satu jendela per HP per menit. */
  const isiSepuluhMenit = (repo: Repositori, sesiId: string) => {
    const daftar = [];
    for (let m = 0; m < 10; m++) {
      daftar.push(jendelaUji(sesiId, "hpbudi000001", AWAL + m * 60_000 + 1000));
      daftar.push(jendelaUji(sesiId, "hprina000001", AWAL + m * 60_000 + 2000, { aktivitas: "lari", langkah: 6 }));
    }
    repo.sisipkanBanyakJendela(daftar);
  };
  /** Jawaban yang dihitung ulang penuh dari DB (tanpa simpanan) untuk pembanding. */
  const tanpaCache = async (repo: Repositori, sesiId: string, jamT: number) => {
    const { hitungRentang, susunRiwayat } = await import("./riwayat.js");
    const b = repo.ambilSesi(sesiId)!;
    const r = hitungRentang(b, jamT, 60)!;
    return susunRiwayat(b, r, 60, repo.riwayatJendela(sesiId, r), repo.tantanganSesi(sesiId));
  };

  it("permintaan berulang: jawaban sama persis dengan hitung ulang penuh, juga saat data baru masuk", async () => {
    const { cookie, sesi, repo, jam } = await siapkanRiwayat();
    isiSepuluhMenit(repo, sesi.id);
    jam.t = AWAL + 10 * 60_000 + 5000;
    const pertama = (await minta(cookie, "GET", urlRiwayat(sesi.id))).json();
    expect(pertama).toEqual(await tanpaCache(repo, sesi.id, jam.t));
    // data baru di kotak terakhir dan di kotak yang belum stabil (kotak 9)
    repo.sisipkanBanyakJendela([
      jendelaUji(sesi.id, "hpbudi000001", AWAL + 9 * 60_000 + 50_000, { aktivitas: "lompat", lompatan: 3 }),
      jendelaUji(sesi.id, "hprina000001", AWAL + 10 * 60_000 + 6000),
    ]);
    jam.t += 2000;
    const kedua = (await minta(cookie, "GET", urlRiwayat(sesi.id))).json();
    expect(kedua).toEqual(await tanpaCache(repo, sesi.id, jam.t));
    expect(kedua.buckets[9].jumps).toBe(3);
    expect(kedua.buckets[10].msgs).toBe(1);
  });

  it("HP dikeluarkan → simpanan dibuang: kotak lama tidak lagi menghitung HP itu", async () => {
    const { cookie, sesi, repo, jam } = await siapkanRiwayat();
    isiSepuluhMenit(repo, sesi.id);
    jam.t = AWAL + 10 * 60_000 + 5000;
    const sebelum = (await minta(cookie, "GET", urlRiwayat(sesi.id))).json();
    expect(sebelum.buckets[0]).toMatchObject({ devices: 2, msgs: 2 });
    expect((await minta(cookie, "POST", "/api/dosen/perangkat/hprina000001/keluarkan")).statusCode).toBe(204);
    const sesudah = (await minta(cookie, "GET", urlRiwayat(sesi.id))).json();
    expect(sesudah.buckets[0]).toMatchObject({ devices: 1, msgs: 1, activities: { lari: 0 } });
    expect(sesudah).toEqual(await tanpaCache(repo, sesi.id, jam.t));
  });

  it("keluarkan massal → simpanan juga dibuang", async () => {
    const { cookie, sesi, repo, jam } = await siapkanRiwayat();
    isiSepuluhMenit(repo, sesi.id);
    jam.t = AWAL + 10 * 60_000 + 5000;
    await minta(cookie, "GET", urlRiwayat(sesi.id));
    const res = await minta(cookie, "POST", `/api/dosen/sesi/${sesi.id}/keluarkan-massal`, {
      payload: { device_ids: ["hpbudi000001", "hprina000001"] },
    });
    expect(res.statusCode).toBe(200);
    const sesudah = (await minta(cookie, "GET", urlRiwayat(sesi.id))).json();
    expect(sesudah.buckets.every((b: { msgs: number }) => b.msgs === 0)).toBe(true);
  });

  it("data sesi lain tidak bocor", async () => {
    const { cookie, sesi, repo } = await siapkanRiwayat();
    repo.sisipkanBanyakJendela([jendelaUji(sesi.id, "hpbudi000001", AWAL + 1000)]);
    expect((await minta(cookie, "POST", `/api/dosen/sesi/${sesi.id}/akhiri`)).statusCode).toBe(200);
    const sesi2 = (await buatSesi(cookie, "Pertemuan 6")).json() as { id: string };
    const j = (await minta(cookie, "GET", urlRiwayat(sesi2.id))).json();
    expect(j.buckets.every((b: { msgs: number }) => b.msgs === 0)).toBe(true);
  });

  it("jendela tepat di batas kotak: masuk kotak berikutnya; tepat di akhir sesi selesai: masuk kotak terakhir", async () => {
    const { cookie, sesi, repo, jam } = await siapkanRiwayat();
    repo.sisipkanBanyakJendela([
      jendelaUji(sesi.id, "hpbudi000001", AWAL), // tepat awal → kotak 0
      jendelaUji(sesi.id, "hpbudi000001", AWAL + 59_999), // kotak 0
      jendelaUji(sesi.id, "hpbudi000001", AWAL + 60_000), // kotak 1
      jendelaUji(sesi.id, "hpbudi000001", AWAL + 120_000), // tepat akhir sesi → kotak terakhir (1), bukan kotak 2
    ]);
    jam.t = AWAL + 120_000;
    expect((await minta(cookie, "POST", `/api/dosen/sesi/${sesi.id}/akhiri`)).statusCode).toBe(200);
    const j = (await minta(cookie, "GET", urlRiwayat(sesi.id))).json();
    expect(j.buckets).toHaveLength(2);
    expect(j.buckets.map((b: { msgs: number }) => b.msgs)).toEqual([2, 2]);
  });

  it("sesi berakhir saat kotak sudah tersimpan: jawaban tetap sama dengan hitung ulang penuh", async () => {
    const { cookie, sesi, repo, jam } = await siapkanRiwayat();
    isiSepuluhMenit(repo, sesi.id);
    jam.t = AWAL + 10 * 60_000 + 5000;
    await minta(cookie, "GET", urlRiwayat(sesi.id)); // simpanan terisi saat masih aktif
    jam.t = AWAL + 4 * 60_000 + 30_000; // jam mundur: sesi diakhiri "di tengah" data
    expect((await minta(cookie, "POST", `/api/dosen/sesi/${sesi.id}/akhiri`)).statusCode).toBe(200);
    jam.t = AWAL + 20 * 60_000;
    const j = (await minta(cookie, "GET", urlRiwayat(sesi.id))).json();
    expect(j.status).toBe("selesai");
    expect(j.buckets).toHaveLength(5);
    expect(j).toEqual(await tanpaCache(repo, sesi.id, jam.t));
  });

  it("hapus sesi → simpanan dibuang: sesi dengan ID sama yang dibuat ulang tidak memakai data lama", async () => {
    const { cookie, sesi, repo, jam } = await siapkanRiwayat();
    isiSepuluhMenit(repo, sesi.id);
    jam.t = AWAL + 10 * 60_000 + 5000;
    const lama = (await minta(cookie, "GET", urlRiwayat(sesi.id))).json();
    expect(lama.buckets[0].msgs).toBe(2);
    expect((await minta(cookie, "DELETE", `/api/dosen/sesi/${sesi.id}`)).statusCode).toBe(204);
    // sesi baru dengan ID dan waktu mulai yang sama, tanpa jendela sama sekali
    repo.buatSesi({ id: sesi.id, kode: "ZZZ999", judul: "Baru", dibuat_pada: AWAL });
    const baru = (await minta(cookie, "GET", urlRiwayat(sesi.id))).json();
    expect(baru.buckets).toHaveLength(11);
    expect(baru.buckets.every((b: { msgs: number }) => b.msgs === 0)).toBe(true);
  });

  it("HP dikeluarkan setelah kotak lama tersimpan di beberapa lebar kotak: semua lebar ikut diperbarui", async () => {
    const { cookie, sesi, repo, jam } = await siapkanRiwayat();
    isiSepuluhMenit(repo, sesi.id);
    jam.t = AWAL + 10 * 60_000 + 5000;
    await minta(cookie, "GET", urlRiwayat(sesi.id, "?bucket_s=60"));
    await minta(cookie, "GET", urlRiwayat(sesi.id, "?bucket_s=300"));
    expect((await minta(cookie, "POST", "/api/dosen/perangkat/hprina000001/keluarkan")).statusCode).toBe(204);
    const j300 = (await minta(cookie, "GET", urlRiwayat(sesi.id, "?bucket_s=300"))).json();
    expect(j300.buckets[0]).toMatchObject({ devices: 1, msgs: 5, activities: { lari: 0 } });
    const j60 = (await minta(cookie, "GET", urlRiwayat(sesi.id, "?bucket_s=60"))).json();
    expect(j60.buckets[3]).toMatchObject({ devices: 1, msgs: 1 });
  });

  it("keluarkan perangkat yang sudah dicabut tidak merusak hasil", async () => {
    const { cookie, sesi, repo, jam } = await siapkanRiwayat();
    isiSepuluhMenit(repo, sesi.id);
    jam.t = AWAL + 10 * 60_000 + 5000;
    await minta(cookie, "GET", urlRiwayat(sesi.id));
    await minta(cookie, "POST", "/api/dosen/perangkat/hprina000001/keluarkan");
    await minta(cookie, "POST", "/api/dosen/perangkat/hprina000001/keluarkan");
    const j = (await minta(cookie, "GET", urlRiwayat(sesi.id))).json();
    expect(j).toEqual(await tanpaCache(repo, sesi.id, jam.t));
  });

  it("bucket_s=10, 30, 60, 300 semuanya 200 dan t_s kelipatan lebar kotak", async () => {
    const { cookie, sesi, jam } = await siapkanRiwayat();
    jam.t = AWAL + 700_000;
    for (const b of [10, 30, 60, 300]) {
      const res = await minta(cookie, "GET", urlRiwayat(sesi.id, `?bucket_s=${b}`));
      expect(res.statusCode, String(b)).toBe(200);
      const j = res.json();
      expect(j.bucket_s).toBe(b);
      expect(j.buckets).toHaveLength(Math.ceil(700 / b));
      expect(j.buckets.every((k: { t_s: number }, i: number) => k.t_s === i * b)).toBe(true);
    }
  });

  it("bucket_s tidak sah bersama parameter lain → 400 permintaan_tidak_valid", async () => {
    const { cookie, sesi } = await siapkanRiwayat();
    const res = await minta(cookie, "GET", urlRiwayat(sesi.id, "?bucket_s=15&x=1"));
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("permintaan_tidak_valid");
  });
});

describe("GET /api/dosen/sesi/:id/ekspor.csv (3.9d, P6–P8)", () => {
  const urlEkspor = (id: string) => `/api/dosen/sesi/${id}/ekspor.csv`;
  let nomorSeq = 0;
  const jendelaUji = (sesiId: string, perangkatId: string, diterima: number, o: Record<string, unknown> = {}) => ({
    sesi_id: sesiId, perangkat_id: perangkatId, seq: ++nomorSeq, ts_perangkat: 1_111_111, diterima_pada: diterima,
    aktivitas: "jalan" as const, keyakinan: 0.9, langkah: 4, lompatan: 0, mag_rata: 10, mag_std: 1,
    frek_dominan: 2, puncak_g: 1.5, min_g: 0.6, baterai: 0.77, bytes_mentah: 3000, bytes_terkirim: 300, latensi_ms: 50,
    ...o,
  });
  const hp = (sesiId: string, id: string, nama: string) => ({
    id, sesi_id: sesiId, nama_panggilan: nama, jenis: "hp" as const, platform: "android" as const,
    token_hash: "x".repeat(64), bergabung_pada: AWAL,
  });
  const siapkanEkspor = async (o: Opsi = {}) => {
    const s = siapkan(o);
    const cookie = await loginBerhasil();
    const sesi = (await buatSesi(cookie)).json() as { id: string };
    s.repo.tambahPerangkat(hp(sesi.id, "hpbudi000001", "Budi"));
    s.repo.tambahPerangkat(hp(sesi.id, "hprina000001", "Rina"));
    return { ...s, cookie, sesi };
  };
  const barisData = (body: string) => body.trimEnd().split("\r\n").slice(1).map((l) => l.split(","));
  const JUDUL =
    "perangkat,jenis,t_detik,seq,aktivitas,keyakinan,langkah,lompatan,mag_rata,mag_std,frek_dominan,puncak_g,min_g,bytes_mentah,bytes_terkirim,latensi_ms";

  it("belum login → 401; sesi tidak ada → 404; id rusak → 400", async () => {
    const { cookie, sesi } = await siapkanEkspor();
    expect((await minta(null, "GET", urlEkspor(sesi.id))).statusCode).toBe(401);
    const tidakAda = await minta(cookie, "GET", urlEkspor("tidakada0001"));
    expect(tidakAda.statusCode).toBe(404);
    expect(tidakAda.json()).toEqual({ error: "sesi_tidak_ditemukan" });
    expect((await minta(cookie, "GET", urlEkspor("A!"))).statusCode).toBe(400);
  });

  it("200: header unduhan, judul kolom, label acak, tanpa nama/ID/baterai/jam absolut", async () => {
    const { cookie, sesi, repo } = await siapkanEkspor();
    repo.sisipkanBanyakJendela([
      jendelaUji(sesi.id, "hpbudi000001", AWAL + 1500),
      jendelaUji(sesi.id, "hprina000001", AWAL + 2000, { aktivitas: "lompat", lompatan: 2, latensi_ms: null }),
    ]);
    const res = await minta(cookie, "GET", urlEkspor(sesi.id));
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("text/csv; charset=utf-8");
    expect(res.headers["content-disposition"]).toBe(`attachment; filename="sesi-${sesi.id}.csv"`);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.body.startsWith(JUDUL + "\r\n")).toBe(true);
    const baris = barisData(res.body);
    expect(baris).toHaveLength(2);
    expect(baris.map((b) => b[0]).sort()).toEqual(["p01", "p02"]);
    expect(baris[0]!.slice(1)).toEqual(["hp", "1.500", String(nomorSeq - 1), "jalan", "0.9", "4", "0", "10", "1", "2", "1.5", "0.6", "3000", "300", "50"]);
    expect(baris[1]!.slice(1, 5)).toEqual(["hp", "2.000", String(nomorSeq), "lompat"]);
    expect(baris[1]![15]).toBe("");
    expect(res.body).not.toMatch(/Budi|Rina|hpbudi|hprina|android|0\.77|1111111|1764480/);
    expect(res.body).not.toContain(sesi.id);
  });

  it("HP yang dikeluarkan tidak ikut; perangkat virtual (bila tersimpan) ikut dengan jenis virtual", async () => {
    const { cookie, sesi, repo } = await siapkanEkspor();
    repo.tambahVirtual(sesi.id, ["virt00000001"], "virtual", AWAL);
    repo.sisipkanBanyakJendela([
      jendelaUji(sesi.id, "hpbudi000001", AWAL + 1000),
      jendelaUji(sesi.id, "hprina000001", AWAL + 1000),
      jendelaUji(sesi.id, "virt00000001", AWAL + 1000),
    ]);
    repo.cabutPerangkat("hprina000001", AWAL + 5000);
    const baris = barisData((await minta(cookie, "GET", urlEkspor(sesi.id))).body);
    expect(baris).toHaveLength(2);
    expect(baris.map((b) => b[1]).sort()).toEqual(["hp", "virtual"]);
    expect(baris.map((b) => b[0]).sort()).toEqual(["p01", "p02"]);
  });

  it("label dibagikan acak baru setiap ekspor", async () => {
    const { cookie, sesi, repo } = await siapkanEkspor();
    const ids = Array.from({ length: 20 }, (_, i) => `hpacak${String(i).padStart(6, "0")}`);
    ids.forEach((id, i) => repo.tambahPerangkat(hp(sesi.id, id, `Acak ${i + 10}`)));
    repo.sisipkanBanyakJendela(ids.map((id, i) => jendelaUji(sesi.id, id, AWAL + i)));
    const peta = async () =>
      barisData((await minta(cookie, "GET", urlEkspor(sesi.id))).body).map((b) => `${b[3]}=${b[0]}`).join(";");
    const a = await peta();
    const b = await peta();
    const c = await peta();
    expect(new Set([a, b, c]).size).toBeGreaterThan(1);
  });

  it("sesi kosong: hanya judul; sesi selesai tetap bisa diekspor", async () => {
    const { cookie, sesi } = await siapkanEkspor();
    expect((await minta(cookie, "GET", urlEkspor(sesi.id))).body).toBe(JUDUL + "\r\n");
    expect((await minta(cookie, "POST", `/api/dosen/sesi/${sesi.id}/akhiri`)).statusCode).toBe(200);
    expect((await minta(cookie, "GET", urlEkspor(sesi.id))).statusCode).toBe(200);
  });

  it("banyak potongan: semua baris ikut sekali, urut waktu server", async () => {
    const { cookie, sesi, repo } = await siapkanEkspor();
    const n = 12_345;
    repo.sisipkanBanyakJendela(
      Array.from({ length: n }, (_, i) => jendelaUji(sesi.id, i % 2 ? "hpbudi000001" : "hprina000001", AWAL + Math.floor(i / 2) * 1000)),
    );
    const baris = barisData((await minta(cookie, "GET", urlEkspor(sesi.id))).body);
    expect(baris).toHaveLength(n);
    expect(new Set(baris.map((b) => b[3])).size).toBe(n);
    const t = baris.map((b) => Number(b[2]));
    expect(t.every((x, i) => i === 0 || x >= t[i - 1]!)).toBe(true);
  });

  it("HEAD tidak menahan kunci ekspor", async () => {
    const { cookie, sesi } = await siapkanEkspor();
    const head = await app.inject({ method: "HEAD", url: urlEkspor(sesi.id), headers: { cookie } });
    expect(head.statusCode).toBe(200);
    expect(head.headers["content-type"]).toBe("text/csv; charset=utf-8");
    expect(head.body).toBe("");
    expect((await app.inject({ method: "HEAD", url: urlEkspor(sesi.id) })).statusCode).toBe(401);
    expect((await minta(cookie, "GET", urlEkspor(sesi.id))).statusCode).toBe(200);
  });

  it("galat database saat foto awal → 500 dan kunci dilepas", async () => {
    let gagal = true;
    const { cookie, sesi } = await siapkanEkspor({
      logger: false,
      ubahRepo: (r) => ({
        ...r,
        fotoEkspor: (id: string) => {
          if (gagal) {
            gagal = false;
            throw new Error("disk penuh");
          }
          return r.fotoEkspor(id);
        },
      }),
    });
    expect((await minta(cookie, "GET", urlEkspor(sesi.id))).statusCode).toBe(500);
    expect((await minta(cookie, "GET", urlEkspor(sesi.id))).statusCode).toBe(200);
  });

  describe("lewat HTTP sungguhan (aliran, tekanan balik)", () => {
    const BANYAK = 40_000; // ±3 MB: lebih besar dari buffer soket, jadi aliran tertahan saat klien berhenti membaca
    const mulaiUnduh = (port: number, path: string, cookie: string) =>
      new Promise<IncomingMessage>((ok, gagal) => {
        const r = request({ host: "127.0.0.1", port, path, headers: { cookie } }, ok);
        r.on("error", gagal);
        r.end();
      });
    const bacaSemua = (res: IncomingMessage) =>
      new Promise<string>((ok, gagal) => {
        const bagian: Buffer[] = [];
        res.on("data", (b: Buffer) => bagian.push(b));
        res.on("end", () => ok(Buffer.concat(bagian).toString("utf8")));
        res.on("error", gagal);
      });
    const siapkanBesar = async () => {
      const s = await siapkanEkspor({ logger: false });
      s.repo.sisipkanBanyakJendela(
        Array.from({ length: BANYAK }, (_, i) => jendelaUji(s.sesi.id, i % 2 ? "hpbudi000001" : "hprina000001", AWAL + i)),
      );
      await app.listen({ port: 0, host: "127.0.0.1" });
      const port = (app.server.address() as AddressInfo).port;
      return { ...s, port };
    };
    const tunggu = async (syarat: () => Promise<boolean>) => {
      for (let i = 0; i < 200; i++) {
        if (await syarat()) return;
        await new Promise((ok) => setTimeout(ok, 20));
      }
      throw new Error("syarat tidak terpenuhi");
    };

    it("ekspor kedua saat ekspor pertama berjalan → 429; isi mengikuti foto awal; kunci lepas setelah selesai", async () => {
      const { cookie, sesi, repo, port } = await siapkanBesar();
      const pertama = await mulaiUnduh(port, urlEkspor(sesi.id), cookie);
      pertama.pause();
      expect(pertama.statusCode).toBe(200);

      const kedua = await minta(cookie, "GET", urlEkspor(sesi.id));
      expect(kedua.statusCode).toBe(429);
      expect(kedua.headers["retry-after"]).toBe("5");
      expect(kedua.json()).toEqual({ error: "ekspor_berjalan" });

      // Sesudah foto awal: jendela baru tidak ikut, HP yang baru dikeluarkan tetap ikut.
      repo.sisipkanBanyakJendela([jendelaUji(sesi.id, "hpbudi000001", AWAL + 1, { seq: 987_654 })]);
      repo.cabutPerangkat("hpbudi000001", AWAL + 50_000);

      const isi = await bacaSemua(pertama.resume());
      const baris = barisData(isi);
      expect(baris).toHaveLength(BANYAK);
      expect(new Set(baris.map((b) => b[0])).size).toBe(2);
      expect(isi).not.toContain("987654");

      await tunggu(async () => (await minta(cookie, "GET", urlEkspor(sesi.id))).statusCode === 200);
    });

    it("klien memutus unduhan di tengah jalan → kunci dilepas", async () => {
      const { cookie, sesi, port } = await siapkanBesar();
      const pertama = await mulaiUnduh(port, urlEkspor(sesi.id), cookie);
      pertama.pause();
      expect((await minta(cookie, "GET", urlEkspor(sesi.id))).statusCode).toBe(429);
      pertama.destroy();
      await tunggu(async () => (await minta(cookie, "GET", urlEkspor(sesi.id))).statusCode === 200);
    });

    it("klien putus sebelum byte pertama (soket mentah, berulang) → kunci tidak macet", async () => {
      const { cookie, sesi, port } = await siapkanBesar();
      for (let i = 0; i < 5; i++) {
        const soket = connect({ host: "127.0.0.1", port });
        soket.on("error", () => {});
        soket.write(`GET ${urlEkspor(sesi.id)} HTTP/1.1\r\nHost: 127.0.0.1\r\nCookie: ${cookie}\r\n\r\n`);
        soket.destroy();
      }
      await tunggu(async () => (await minta(cookie, "GET", urlEkspor(sesi.id))).statusCode === 200);
    });

    it("galat database di tengah potongan → unduhan terputus (tidak menggantung) dan kunci dilepas", async () => {
      let panggilan = 0;
      const s = await siapkanEkspor({
        logger: false,
        ubahRepo: (r) => ({
          ...r,
          potonganEkspor: (...a: Parameters<Repositori["potonganEkspor"]>) => {
            if (++panggilan === 2) throw new Error("disk rusak");
            return r.potonganEkspor(...a);
          },
        }),
      });
      s.repo.sisipkanBanyakJendela(
        Array.from({ length: 12_000 }, (_, i) => jendelaUji(s.sesi.id, i % 2 ? "hpbudi000001" : "hprina000001", AWAL + i)),
      );
      await app.listen({ port: 0, host: "127.0.0.1" });
      const port = (app.server.address() as AddressInfo).port;
      const res = await mulaiUnduh(port, urlEkspor(s.sesi.id), s.cookie);
      const hasil = await Promise.race([
        bacaSemua(res).then(() => (res.complete ? "selesai-utuh" : "terputus"), () => "terputus"),
        new Promise<string>((ok) => setTimeout(() => ok("menggantung"), 5000)),
      ]);
      expect(hasil).toBe("terputus");
      await tunggu(async () => (await minta(s.cookie, "GET", urlEkspor(s.sesi.id))).statusCode === 200);
    });

    it("sesi dihapus di tengah ekspor → unduhan terputus (tidak tampak utuh), kunci lepas, lalu 404", async () => {
      let panggilan = 0;
      let idSesi = "";
      const s = await siapkanEkspor({
        logger: false,
        ubahRepo: (r) => ({
          ...r,
          potonganEkspor: (...a: Parameters<Repositori["potonganEkspor"]>) => {
            const hasil = r.potonganEkspor(...a);
            if (++panggilan === 1) r.hapusSesi(idSesi); // sesudah potongan pertama
            return hasil;
          },
        }),
      });
      idSesi = s.sesi.id;
      s.repo.sisipkanBanyakJendela(
        Array.from({ length: 12_000 }, (_, i) => jendelaUji(s.sesi.id, i % 2 ? "hpbudi000001" : "hprina000001", AWAL + i)),
      );
      await app.listen({ port: 0, host: "127.0.0.1" });
      const port = (app.server.address() as AddressInfo).port;
      const res = await mulaiUnduh(port, urlEkspor(s.sesi.id), s.cookie);
      expect(res.statusCode).toBe(200);
      const hasil = await Promise.race([
        bacaSemua(res).then(() => (res.complete ? "selesai-utuh" : "terputus"), () => "terputus"),
        new Promise<string>((ok) => setTimeout(() => ok("menggantung"), 5000)),
      ]);
      expect(hasil).toBe("terputus");
      await tunggu(async () => (await minta(s.cookie, "GET", urlEkspor(s.sesi.id))).statusCode === 404);
      // kunci sudah lepas: ekspor sesi lain (baru) langsung boleh
      const baru = await minta(s.cookie, "POST", "/api/dosen/sesi", { payload: { title: "Baru" } });
      expect(baru.statusCode).toBe(201);
      expect((await minta(s.cookie, "GET", urlEkspor((baru.json() as { id: string }).id))).statusCode).toBe(200);
    });
  });

  it("jumlah baris tepat kelipatan 5000 (10.000): semua ikut sekali", async () => {
    const { cookie, sesi, repo } = await siapkanEkspor();
    repo.sisipkanBanyakJendela(
      Array.from({ length: 10_000 }, (_, i) => jendelaUji(sesi.id, i % 2 ? "hpbudi000001" : "hprina000001", AWAL + (i % 7))),
    );
    const res = await minta(cookie, "GET", urlEkspor(sesi.id));
    const baris = barisData(res.body);
    expect(baris).toHaveLength(10_000);
    expect(new Set(baris.map((b) => b[3])).size).toBe(10_000);
    expect(res.body.endsWith("\r\n")).toBe(true);
  });

  it("5000 baris berwaktu sama persis melewati batas potongan: tidak ada yang hilang", async () => {
    const { cookie, sesi, repo } = await siapkanEkspor();
    repo.sisipkanBanyakJendela(
      Array.from({ length: 5_003 }, (_, i) => jendelaUji(sesi.id, i % 2 ? "hpbudi000001" : "hprina000001", AWAL + 2000)),
    );
    const baris = barisData((await minta(cookie, "GET", urlEkspor(sesi.id))).body);
    expect(baris).toHaveLength(5_003);
    expect(new Set(baris.map((b) => b[3])).size).toBe(5_003);
  });

  it("HEAD untuk sesi yang tidak ada → 404, dan tidak memakai kunci", async () => {
    const { cookie } = await siapkanEkspor();
    const head = await app.inject({ method: "HEAD", url: urlEkspor("tidakada0001"), headers: { cookie } });
    expect(head.statusCode).toBe(404);
  });
});
