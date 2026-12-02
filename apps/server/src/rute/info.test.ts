import { afterEach, describe, expect, it } from "vitest";
import { skemaInfoJawaban } from "@iot/shared";
import type { FastifyInstance } from "fastify";
import { bukaBasisData } from "../db/basisdata.js";
import { buatRepositori } from "../db/repositori.js";
import { bangunAplikasi } from "../aplikasi.js";
import { bacaKonfigurasi } from "../konfigurasi.js";

/** Database kosong di memori untuk tiap aplikasi uji (ditambahkan di tugas 3.1). */
const repoUji = () => buatRepositori(bukaBasisData(":memory:"));

const konfig = (env: Record<string, string> = {}) =>
  bacaKonfigurasi({ TEACHER_PASSWORD: "kata-sandi-dosen-kuat", ...env });

let app: FastifyInstance;
afterEach(async () => {
  await app?.close();
});

describe("GET /api/info", () => {
  it("menjawab 200 dengan jam palsu dan lolos skemaInfoJawaban", async () => {
    app = bangunAplikasi({ repo: repoUji(), konfigurasi: konfig(), jam: () => 1_764_480_000_000 });
    const res = await app.inject({ method: "GET", url: "/api/info" });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("application/json");
    const badan = res.json();
    expect(badan).toEqual({ session_title: null, public_url: null, server_time: 1_764_480_000_000 });
    expect(skemaInfoJawaban.safeParse(badan).success).toBe(true);
  });
  it("memakai header Cache-Control no-store", async () => {
    app = bangunAplikasi({ repo: repoUji(), konfigurasi: konfig() });
    const res = await app.inject({ method: "GET", url: "/api/info" });
    expect(res.headers["cache-control"]).toBe("no-store");
  });
  it("menampilkan URL publik tanpa garis miring akhir dari konfigurasi", async () => {
    app = bangunAplikasi({ repo: repoUji(), konfigurasi: konfig({ PUBLIC_URL: "https://a.example.com/" }), jam: () => 5 });
    const badan = (await app.inject({ method: "GET", url: "/api/info" })).json();
    expect(badan.public_url).toBe("https://a.example.com");
    expect(skemaInfoJawaban.safeParse(badan).success).toBe(true);
  });
  it("server_time mengikuti jam pada setiap permintaan", async () => {
    let t = 100;
    app = bangunAplikasi({ repo: repoUji(), konfigurasi: konfig(), jam: () => t++ });
    const a = (await app.inject({ method: "GET", url: "/api/info" })).json();
    const b = (await app.inject({ method: "GET", url: "/api/info" })).json();
    expect(b.server_time).toBeGreaterThan(a.server_time);
  });
  it("tidak membocorkan kata sandi dosen dan hanya berisi tiga field", async () => {
    app = bangunAplikasi({ repo: repoUji(), konfigurasi: konfig() });
    const teks = (await app.inject({ method: "GET", url: "/api/info" })).body;
    expect(teks).not.toContain("kata-sandi-dosen-kuat");
    expect(Object.keys(JSON.parse(teks)).sort()).toEqual(["public_url", "server_time", "session_title"]);
  });
  it("menampilkan judul sesi aktif dari database", async () => {
    const repo = repoUji();
    repo.buatSesi({ id: "sesi0001", kode: "ABC123", judul: "Kelas IoT Pagi", dibuat_pada: 10 });
    app = bangunAplikasi({ repo, konfigurasi: konfig(), jam: () => 1 });
    const badan = (await app.inject({ method: "GET", url: "/api/info" })).json();
    expect(badan.session_title).toBe("Kelas IoT Pagi");
    expect(skemaInfoJawaban.safeParse(badan).success).toBe(true);
  });
  // Diubah karena migrasi 004 (review 3.3 Q2): dua sesi aktif kini mustahil. Yang diuji:
  // judul diambil dari satu-satunya sesi aktif, bukan dari sesi selesai yang lebih baru.
  it("judul diambil dari sesi aktif, bukan dari sesi selesai yang dibuat lebih baru", async () => {
    const repo = repoUji();
    repo.buatSesi({ id: "baru0001", kode: "BBBBBB", judul: "Sesi Selesai Baru", dibuat_pada: 20 });
    repo.akhiriSesi("baru0001", 30);
    repo.buatSesi({ id: "lama0001", kode: "AAAAAA", judul: "Sesi Aktif", dibuat_pada: 10 });
    app = bangunAplikasi({ repo, konfigurasi: konfig() });
    const badan = (await app.inject({ method: "GET", url: "/api/info" })).json();
    expect(badan.session_title).toBe("Sesi Aktif");
  });
  it("bila satu-satunya sesi sudah selesai, session_title null", async () => {
    const repo = repoUji();
    repo.buatSesi({ id: "sesi0001", kode: "ABC123", judul: "Kelas", dibuat_pada: 10 });
    repo.akhiriSesi("sesi0001", 20);
    app = bangunAplikasi({ repo, konfigurasi: konfig() });
    const badan = (await app.inject({ method: "GET", url: "/api/info" })).json();
    expect(badan.session_title).toBeNull();
  });
  // Diubah karena migrasi 004 (review 3.3 Q2): setelah sesi aktif diakhiri judul menjadi null,
  // lalu sesi aktif baru yang dibuat kemudian langsung muncul.
  it("judul menjadi null setelah sesi aktif diakhiri, lalu berganti ke sesi aktif baru", async () => {
    const repo = repoUji();
    repo.buatSesi({ id: "lama0001", kode: "AAAAAA", judul: "Sesi Lama", dibuat_pada: 10 });
    app = bangunAplikasi({ repo, konfigurasi: konfig() });
    const ambil = async () => (await app.inject({ method: "GET", url: "/api/info" })).json();
    expect((await ambil()).session_title).toBe("Sesi Lama");
    repo.akhiriSesi("lama0001", 30);
    expect((await ambil()).session_title).toBeNull();
    repo.buatSesi({ id: "baru0001", kode: "BBBBBB", judul: "Sesi Baru", dibuat_pada: 40 });
    expect((await ambil()).session_title).toBe("Sesi Baru");
  });
  it("metode POST ke /api/info ditolak (404 JSON)", async () => {
    app = bangunAplikasi({ repo: repoUji(), konfigurasi: konfig() });
    const res = await app.inject({ method: "POST", url: "/api/info", payload: {} });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: "tidak_ditemukan" });
  });
});
