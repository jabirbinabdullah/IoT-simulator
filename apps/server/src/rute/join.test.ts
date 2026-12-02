import { Writable } from "node:stream";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { skemaJoinJawaban } from "@iot/shared";
import { afterEach, describe, expect, it } from "vitest";
import { bangunAplikasi } from "../aplikasi.js";
import { bukaBasisData } from "../db/basisdata.js";
import { buatRepositori } from "../db/repositori.js";
import { cocokToken, hashToken } from "../keamanan/token.js";
import { bacaKonfigurasi } from "../konfigurasi.js";
import { StatusJoin } from "../status-join.js";
import { BATAS_BARIS_HP, BATAS_HP_AKTIF } from "./join.js";

const SANDI = "kata-sandi-dosen-kuat";
const AWAL = 1_764_480_000_000;
const SESI = "sesi0001";
const KODE = "ABC234";

let app: FastifyInstance;
afterEach(async () => {
  await app?.close();
});

function siapkan(logger?: Parameters<typeof bangunAplikasi>[0]["logger"]) {
  const jam = { t: AWAL };
  const repo = buatRepositori(bukaBasisData(":memory:"));
  const statusJoin = new StatusJoin();
  app = bangunAplikasi({
    repo,
    konfigurasi: bacaKonfigurasi({ TEACHER_PASSWORD: SANDI, PUBLIC_URL: "https://kelas-uji.trycloudflare.com" }),
    jam: () => jam.t,
    statusJoin,
    logger,
  });
  repo.buatSesi({ id: SESI, kode: KODE, judul: "Kelas IoT", dibuat_pada: AWAL });
  return { jam, repo, statusJoin };
}

interface OpsiJoin {
  code?: string;
  nickname?: string;
  platform?: string;
  ip?: string;
  soket?: string;
  payload?: unknown;
}

function gabung(o: OpsiJoin = {}): Promise<LightMyRequestResponse> {
  const headers: Record<string, string> = {};
  if (o.ip) headers["cf-connecting-ip"] = o.ip;
  return app.inject({
    method: "POST",
    url: "/api/join",
    remoteAddress: o.soket ?? "127.0.0.1",
    headers,
    payload: o.payload ?? {
      code: o.code ?? KODE,
      nickname: o.nickname ?? "Rina",
      platform: o.platform ?? "android",
    },
  });
}

const ipUnik = (i: number) => `10.${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}`;

/** Isi perangkat HP langsung lewat repositori (tanpa lewat rute, jadi tidak memakai ember). */
function isiHp(repo: ReturnType<typeof siapkan>["repo"], jumlah: number) {
  for (let i = 0; i < jumlah; i++) {
    repo.tambahPerangkat({
      id: `hp${String(i).padStart(5, "0")}`,
      sesi_id: SESI,
      nama_panggilan: `Hp${i}`,
      jenis: "hp",
      platform: "android",
      token_hash: "h",
      bergabung_pada: AWAL,
    });
  }
}

describe("POST /api/join: jalur sukses", () => {
  it("mengembalikan 201 dengan jawaban yang lolos skema dan tidak boleh disimpan cache", async () => {
    siapkan();
    const res = await gabung();
    expect(res.statusCode).toBe(201);
    expect(res.headers["cache-control"]).toBe("no-store");
    const j = skemaJoinJawaban.parse(res.json());
    expect(j.token).toMatch(/^[0-9a-f]{64}$/);
    expect(j.session_id).toBe(SESI);
    expect(j.session_title).toBe("Kelas IoT");
    expect(j.nickname).toBe("Rina");
    expect(j.mqtt_path).toBe("/mqtt");
    expect(j.server_time).toBe(AWAL);
  });

  it("database menyimpan hash token, bukan token aslinya", async () => {
    const { repo } = siapkan();
    const j = (await gabung()).json();
    const baris = repo.ambilPerangkat(j.device_id)!;
    expect(baris.token_hash).not.toBe(j.token);
    expect(baris.token_hash).toBe(hashToken(j.token));
    expect(cocokToken(j.token, baris.token_hash)).toBe(true);
    expect(JSON.stringify(baris)).not.toContain(j.token);
    expect(baris.jenis).toBe("hp");
    expect(baris.platform).toBe("android");
    expect(baris.nama_panggilan).toBe("Rina");
  });

  it("mencatat peristiwa gabung beserta platform", async () => {
    const { repo } = siapkan();
    const j = (await gabung({ platform: "ios" })).json();
    const p = repo.peristiwaTerbaru(SESI, 10);
    expect(p).toHaveLength(1);
    expect(p[0]!.jenis).toBe("gabung");
    expect(p[0]!.perangkat_id).toBe(j.device_id);
    expect(JSON.parse(p[0]!.detail!)).toEqual({ platform: "ios" });
  });

  it("kode huruf kecil dan berspasi di ujung tetap diterima", async () => {
    siapkan();
    const res = await gabung({ code: "  abc234 " });
    expect(res.statusCode).toBe(201);
  });

  it("dua perangkat mendapat device_id dan token berbeda", async () => {
    siapkan();
    const a = (await gabung({ nickname: "Ani" })).json();
    const b = (await gabung({ nickname: "Budi" })).json();
    expect(a.device_id).not.toBe(b.device_id);
    expect(a.token).not.toBe(b.token);
  });
});

describe("POST /api/join: galat", () => {
  it("body rusak: kolom kurang, kolom asing, platform salah, kode salah format -> 400", async () => {
    siapkan();
    const kasus: unknown[] = [
      {},
      { code: KODE, nickname: "Rina" },
      { code: KODE, nickname: "Rina", platform: "windows" },
      { code: KODE, nickname: "Rina", platform: "ios", ekstra: 1 },
      { code: "AB", nickname: "Rina", platform: "ios" },
      { code: KODE, nickname: "R", platform: "ios" },
      { code: KODE, nickname: "12345", platform: "ios" },
      { code: 123456, nickname: "Rina", platform: "ios" },
    ];
    for (const payload of kasus) {
      const res = await gabung({ payload });
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toBe("permintaan_tidak_valid");
      expect(Array.isArray(res.json().fields)).toBe(true);
      expect(res.headers["cache-control"]).toBe("no-store");
    }
  });

  it("kode tidak ada -> 404 kode_tidak_ditemukan", async () => {
    siapkan();
    const res = await gabung({ code: "ZZZZZZ" });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: "kode_tidak_ditemukan" });
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it("kode sesi yang sudah selesai -> 404", async () => {
    const { repo } = siapkan();
    repo.akhiriSesi(SESI, AWAL + 1);
    const res = await gabung();
    expect(res.statusCode).toBe(404);
    expect(res.json().error).toBe("kode_tidak_ditemukan");
  });

  it("join dikunci -> 403 join_dikunci, dan bisa dibuka lagi", async () => {
    const { statusJoin } = siapkan();
    statusJoin.atur(SESI, true);
    const res = await gabung();
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: "join_dikunci" });
    expect(res.headers["cache-control"]).toBe("no-store");
    statusJoin.atur(SESI, false);
    expect((await gabung()).statusCode).toBe(201);
  });

  it("kunci join lewat endpoint dosen diikuti rute join, lalu dibuka lagi", async () => {
    siapkan();
    const login = await app.inject({
      method: "POST",
      url: "/api/dosen/login",
      remoteAddress: "127.0.0.1",
      headers: { origin: "http://localhost:3000" },
      payload: { password: SANDI },
    });
    expect(login.statusCode).toBe(204);
    const c = login.cookies.find((x) => x.name === "dosen")!;
    const atur = (locked: boolean) =>
      app.inject({
        method: "POST",
        url: `/api/dosen/sesi/${SESI}/kunci-join`,
        headers: { cookie: `dosen=${c.value}`, origin: "http://localhost:3000" },
        payload: { locked },
      });
    expect((await atur(true)).statusCode).toBe(200);
    expect((await gabung()).statusCode).toBe(403);
    expect((await atur(false)).statusCode).toBe(200);
    expect((await gabung()).statusCode).toBe(201);
  });

  it("nama berisi kata kasar -> 400 nama_tidak_pantas dengan fields nickname", async () => {
    siapkan();
    const res = await gabung({ nickname: "Anjing" });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "nama_tidak_pantas", fields: ["nickname"] });
  });

  it("galat tidak menggemakan masukan pengguna", async () => {
    siapkan();
    const rahasia = "QzXjMarkerUnik";
    const hasil = [
      await gabung({ payload: { code: KODE, nickname: rahasia, platform: "windows" } }),
      await gabung({ payload: { code: KODE, nickname: `${rahasia}!!`, platform: "ios" } }),
      await gabung({ code: "AAAAAA", nickname: rahasia }),
      await gabung({ nickname: "Anjing" }),
    ];
    for (const r of hasil) {
      expect(r.body).not.toContain(rahasia);
      expect(r.body).not.toContain("Anjing");
      expect(r.body).not.toContain("AAAAAA");
    }
    const kodeSalah = await gabung({ payload: { code: "KodeAneh99", nickname: "Rina", platform: "ios" } });
    expect(kodeSalah.body).not.toContain("KodeAneh99");
  });

  it("body lebih dari 4 KB ditolak dan tidak membuat perangkat", async () => {
    const { repo } = siapkan();
    const res = await gabung({ payload: { code: KODE, nickname: "A".repeat(5000), platform: "ios" } });
    expect(res.statusCode).toBe(413);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.body).not.toContain("AAAA");
    expect(repo.hitungPerangkat(SESI, "hp")).toBe(0);
  });

  it("body bukan JSON ditolak tanpa menggemakan isinya", async () => {
    siapkan();
    const res = await app.inject({
      method: "POST",
      url: "/api/join",
      headers: { "content-type": "application/json" },
      payload: "{rusak-sekali",
    });
    expect(res.statusCode).toBe(400);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.body).not.toContain("rusak-sekali");
  });

  it("indeks UNIQUE kerangka di DB tetap menjaga bila cek awal terlewat -> 409 nama_dipakai", async () => {
    const repo = buatRepositori(bukaBasisData(":memory:"));
    // Repo palsu: cek kerangka selalu bilang "belum dipakai", jadi hanya DB yang bisa menolak.
    app = bangunAplikasi({
      repo: { ...repo, kerangkaDipakai: () => false },
      konfigurasi: bacaKonfigurasi({ TEACHER_PASSWORD: SANDI }),
      jam: () => AWAL,
    });
    repo.buatSesi({ id: SESI, kode: KODE, judul: "Kelas IoT", dibuat_pada: AWAL });
    expect((await gabung()).statusCode).toBe(201);
    const kedua = await gabung();
    expect(kedua.statusCode).toBe(409);
    expect(kedua.json()).toEqual({ error: "nama_dipakai" });
    expect(repo.hitungPerangkat(SESI, "hp")).toBe(1);
  });
});

describe("POST /api/join: nama unik", () => {
  it("nama bentrok diberi akhiran 2, 3, ...", async () => {
    siapkan();
    const n = [];
    for (let i = 0; i < 3; i++) n.push((await gabung({ nickname: "Rina" })).json().nickname);
    expect(n).toEqual(["Rina", "Rina2", "Rina3"]);
  });

  it("nama yang tampak sama (RINA, Rína) ikut diberi akhiran", async () => {
    const { repo } = siapkan();
    const a = (await gabung({ nickname: "Rina" })).json();
    const b = await gabung({ nickname: "RINA" });
    const c = await gabung({ nickname: "Rína" });
    expect(a.nickname).toBe("Rina");
    expect(b.statusCode).toBe(201);
    expect(b.json().nickname).toBe("RINA2");
    expect(c.statusCode).toBe(201);
    expect(c.json().nickname).toBe("Rína3");
    expect(repo.hitungPerangkatAktif(SESI, "hp")).toBe(3);
  });

  it("perangkat yang dicabut melepaskan namanya", async () => {
    const { repo } = siapkan();
    const a = (await gabung({ nickname: "Rina" })).json();
    repo.cabutPerangkat(a.device_id, AWAL + 5);
    const b = (await gabung({ nickname: "Rina" })).json();
    expect(b.nickname).toBe("Rina");
  });

  it("nama 20 karakter yang bentrok dipotong agar tetap 20 karakter", async () => {
    siapkan();
    const panjang = "Abcdefghijklmnopqrst";
    expect((await gabung({ nickname: panjang })).json().nickname).toBe(panjang);
    const kedua = await gabung({ nickname: panjang });
    expect(kedua.statusCode).toBe(201);
    expect(kedua.json().nickname).toBe("Abcdefghijklmnopqrs2");
    expect(kedua.json().nickname).toHaveLength(20);
  });

  it("nama sama dari tiga sesi berbeda tidak saling bentrok", async () => {
    const { repo } = siapkan();
    expect((await gabung({ nickname: "Rina" })).json().nickname).toBe("Rina");
    repo.akhiriSesi(SESI, AWAL + 1);
    repo.buatSesi({ id: "sesi0002", kode: "XYZ789", judul: "Lain", dibuat_pada: AWAL + 2 });
    expect((await gabung({ code: "XYZ789", nickname: "Rina" })).json().nickname).toBe("Rina");
  });

  it("join bersamaan dengan nama sama menghasilkan nama unik semua", async () => {
    const { repo } = siapkan();
    const hasil = await Promise.all(
      Array.from({ length: 40 }, (_, i) => gabung({ nickname: "Rina", ip: ipUnik(i + 1) })),
    );
    expect(hasil.every((r) => r.statusCode === 201)).toBe(true);
    const nama = hasil.map((r) => r.json().nickname as string);
    expect(new Set(nama.map((x) => x.toLowerCase())).size).toBe(40);
    expect(repo.hitungPerangkatAktif(SESI, "hp")).toBe(40);
  });

  it("semua akhiran 2..99 terpakai -> 409 nama_dipakai", async () => {
    const { repo } = siapkan();
    // 99 nama: Rina, Rina2 ... Rina99 diisi langsung ke DB
    const tambah = (i: number, nama: string) =>
      repo.tambahPerangkat({
        id: `p${String(i).padStart(6, "0")}`,
        sesi_id: SESI,
        nama_panggilan: nama,
        jenis: "hp",
        platform: "android",
        token_hash: "h",
        bergabung_pada: AWAL,
      });
    tambah(0, "Rina");
    for (let n = 2; n <= 99; n++) tambah(n, `Rina${n}`);
    const res = await gabung({ nickname: "Rina" });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "nama_dipakai" });
    expect(res.headers["cache-control"]).toBe("no-store");
  });
});

describe("POST /api/join: kuota perangkat", () => {
  it("100 HP aktif -> 403 sesi_penuh; perangkat dicabut tidak dihitung", async () => {
    const { repo } = siapkan();
    isiHp(repo, BATAS_HP_AKTIF);
    const penuh = await gabung({ nickname: "Baru" });
    expect(penuh.statusCode).toBe(403);
    expect(penuh.json()).toEqual({ error: "sesi_penuh" });
    repo.cabutPerangkat("hp00000", AWAL + 1);
    expect((await gabung({ nickname: "Baru" })).statusCode).toBe(201);
    expect((await gabung({ nickname: "Baru2x" })).statusCode).toBe(403);
  });

  it("perangkat virtual tidak menghabiskan kuota HP", async () => {
    const { repo } = siapkan();
    for (let i = 0; i < 100; i++) {
      repo.tambahPerangkat({
        id: `sim${String(i).padStart(5, "0")}`,
        sesi_id: SESI,
        nama_panggilan: `Sim${i}`,
        jenis: "virtual",
        platform: "sim",
        token_hash: "h",
        bergabung_pada: AWAL,
      });
    }
    expect((await gabung()).statusCode).toBe(201);
  });

  it("300 baris HP (termasuk yang dicabut) -> 403 sesi_penuh walau yang aktif sedikit", async () => {
    const { repo } = siapkan();
    isiHp(repo, BATAS_BARIS_HP);
    for (let i = 0; i < 250; i++) repo.cabutPerangkat(`hp${String(i).padStart(5, "0")}`, AWAL + 1);
    expect(repo.hitungPerangkatAktif(SESI, "hp")).toBe(50);
    const res = await gabung({ nickname: "Baru" });
    expect(res.statusCode).toBe(403);
    expect(res.json().error).toBe("sesi_penuh");
  });
});

describe("POST /api/join: pembatas laju", () => {
  it("151 permintaan dari IP yang sama -> yang ke-151 ditolak 429 dengan Retry-After", async () => {
    siapkan();
    for (let i = 0; i < 150; i++) {
      expect((await gabung({ payload: {}, ip: "203.0.113.9" })).statusCode).toBe(400);
    }
    const res = await gabung({ payload: {}, ip: "203.0.113.9" });
    expect(res.statusCode).toBe(429);
    expect(res.json()).toEqual({ error: "terlalu_sering" });
    expect(Number(res.headers["retry-after"])).toBeGreaterThanOrEqual(1);
    expect(res.headers["cache-control"]).toBe("no-store");
    // IP lain tetap lolos
    expect((await gabung({ ip: "203.0.113.10" })).statusCode).toBe(201);
  });

  it("jam dimajukan -> ember per IP terisi lagi", async () => {
    const { jam } = siapkan();
    for (let i = 0; i < 150; i++) await gabung({ payload: {}, ip: "203.0.113.9" });
    expect((await gabung({ payload: {}, ip: "203.0.113.9" })).statusCode).toBe(429);
    jam.t += 2000; // +2/dtk -> 4 token
    expect((await gabung({ payload: {}, ip: "203.0.113.9" })).statusCode).toBe(400);
  });

  it("alamat IPv6 dalam blok /64 yang sama berbagi satu ember", async () => {
    siapkan();
    for (let i = 0; i < 150; i++) await gabung({ payload: {}, ip: `2001:db8:1:2::${i + 1}` });
    expect((await gabung({ payload: {}, ip: "2001:db8:1:2:ffff::9" })).statusCode).toBe(429);
    expect((await gabung({ payload: {}, ip: "2001:db8:1:3::1" })).statusCode).toBe(400);
  });

  it("header CF-Connecting-IP hanya dipercaya dari loopback", async () => {
    siapkan();
    // soket langsung dari IP luar: header palsu yang berganti-ganti tidak memberi ember baru
    for (let i = 0; i < 150; i++) {
      await gabung({ payload: {}, soket: "198.51.100.7", ip: ipUnik(i + 1) });
    }
    expect((await gabung({ payload: {}, soket: "198.51.100.7", ip: "192.0.2.200" })).statusCode).toBe(429);
    // dari loopback (cloudflared) header dipakai sebagai IP klien
    expect((await gabung({ payload: {}, soket: "127.0.0.1", ip: "192.0.2.201" })).statusCode).toBe(400);
  });

  it("300 kode salah dari IP berbeda lalu kode salah lagi -> 429, tetapi kode benar tetap 201", async () => {
    const { jam } = siapkan({ level: "warn", stream: new Writable({ write: (_c, _e, cb) => cb() }) });
    for (let i = 0; i < 300; i++) {
      expect((await gabung({ code: "ZZZZZZ", ip: ipUnik(i + 1) })).statusCode).toBe(404);
    }
    const ditolak = await gabung({ code: "ZZZZZZ", ip: ipUnik(1000) });
    expect(ditolak.statusCode).toBe(429);
    expect(ditolak.headers["retry-after"]).toBeDefined();
    const benar = await gabung({ code: KODE, ip: ipUnik(1001) });
    expect(benar.statusCode).toBe(201);
    // ember terisi lagi seiring waktu
    jam.t += 2000;
    expect((await gabung({ code: "ZZZZZZ", ip: ipUnik(1002) })).statusCode).toBe(404);
  });

  it("log peringatan muncul saat ember global habis, tanpa kode dan IP, paling banyak 1x per menit", async () => {
    const baris: string[] = [];
    const { jam } = siapkan({
      level: "warn",
      stream: new Writable({
        write(c, _e, cb) {
          baris.push(String(c));
          cb();
        },
      }),
    });
    const peringatan = () => baris.filter((b) => b.includes("batas global join gagal")).length;
    for (let i = 0; i < 300; i++) await gabung({ code: "ZZZZZZ", ip: ipUnik(i + 1) });
    expect(peringatan()).toBe(0);
    // serangan berlanjut: banyak 429 dalam semenit -> hanya satu baris peringatan
    for (let i = 0; i < 30; i++) {
      jam.t += 1000;
      // token yang terisi 1/dtk langsung dihabiskan lagi
      await gabung({ code: "ZZZZZZ", ip: ipUnik(2000 + i) });
      expect((await gabung({ code: "ZZZZZZ", ip: ipUnik(3000 + i) })).statusCode).toBe(429);
    }
    expect(peringatan()).toBe(1);
    // lewat semenit, masih diserang -> boleh satu peringatan lagi
    jam.t += 60_000;
    for (let i = 0; i < 61; i++) await gabung({ code: "ZZZZZZ", ip: ipUnik(4000 + i) });
    expect((await gabung({ code: "ZZZZZZ", ip: ipUnik(5000) })).statusCode).toBe(429);
    expect(peringatan()).toBe(2);
    const log = baris.join("");
    expect(log).not.toContain("ZZZZZZ");
    expect(log).not.toMatch(/10\.0\.\d+\.\d+/);
  });

  it("kode salah yang tertolak format (400) tidak mengurangi ember global", async () => {
    siapkan();
    for (let i = 0; i < 400; i++) await gabung({ code: "AB", ip: ipUnik(i + 1) });
    expect((await gabung({ code: "ZZZZZZ", ip: ipUnik(5000) })).statusCode).toBe(404);
  });

  it("ember per sesi: join BERHASIL ke-121 -> 429 + satu peringatan log; jam maju -> terisi lagi", async () => {
    const baris: string[] = [];
    const { repo, jam } = siapkan({
      level: "warn",
      stream: new Writable({
        write(c, _e, cb) {
          baris.push(String(c));
          cb();
        },
      }),
    });
    // 120 join berhasil; setiap perangkat langsung dicabut supaya kuota 100 aktif tidak tercapai
    for (let i = 0; i < 120; i++) {
      const r = await gabung({ ip: ipUnik(i + 1), nickname: "Rina" });
      expect(r.statusCode).toBe(201);
      repo.cabutPerangkat(r.json().device_id, jam.t);
    }
    const res = await gabung({ ip: ipUnik(500) });
    expect(res.statusCode).toBe(429);
    expect(res.headers["retry-after"]).toBeDefined();
    expect((await gabung({ ip: ipUnik(501) })).statusCode).toBe(429);
    expect(baris.filter((b) => b.includes("batas join per sesi")).length).toBe(1);
    jam.t += 1000;
    expect((await gabung({ ip: ipUnik(502) })).statusCode).toBe(201);
  });

  it("join yang GAGAL tidak menguras ember sesi (review 3.4, temuan 1)", async () => {
    const { repo } = siapkan();
    // 200 join dengan nama kasar dari banyak IP -> 400, ember sesi tetap utuh
    for (let i = 0; i < 200; i++) {
      expect((await gabung({ ip: ipUnik(i + 1), nickname: "anjing" })).statusCode).toBe(400);
    }
    // sesi penuh juga tidak menguras ember
    isiHp(repo, BATAS_HP_AKTIF);
    for (let i = 0; i < 150; i++) {
      expect((await gabung({ ip: ipUnik(1000 + i) })).statusCode).toBe(403);
    }
    for (let i = 0; i < 10; i++) repo.cabutPerangkat(`hp${String(i).padStart(5, "0")}`, AWAL);
    // ember sesi masih utuh: 10 slot yang dibebaskan bisa langsung diisi join sah
    for (let i = 0; i < 10; i++) {
      expect((await gabung({ ip: ipUnik(3000 + i), nickname: `Budi${i}` })).statusCode).toBe(201);
    }
    const sah = await gabung({ ip: ipUnik(4000), nickname: "Sari" });
    expect(sah.statusCode).toBe(403); // kuota 100 aktif lagi, bukan 429
  });

  it("join yang ditolak 409 nama_dipakai juga tidak menguras ember sesi", async () => {
    const repo = buatRepositori(bukaBasisData(":memory:"));
    let semuaDipakai = true;
    // Repo palsu: selama semuaDipakai, setiap kerangka dianggap sudah dipakai -> 409.
    app = bangunAplikasi({
      repo: { ...repo, kerangkaDipakai: (s, k) => semuaDipakai || repo.kerangkaDipakai(s, k) },
      konfigurasi: bacaKonfigurasi({ TEACHER_PASSWORD: SANDI }),
      jam: () => AWAL,
    });
    repo.buatSesi({ id: SESI, kode: KODE, judul: "Kelas IoT", dibuat_pada: AWAL });
    for (let i = 0; i < 150; i++) {
      expect((await gabung({ ip: ipUnik(i + 1) })).statusCode).toBe(409);
    }
    semuaDipakai = false;
    expect((await gabung({ ip: ipUnik(999) })).statusCode).toBe(201);
  });

  it("perangkat dan peristiwa gabung dibuat dalam satu transaksi (review 3.4, temuan 2)", async () => {
    const repo = buatRepositori(bukaBasisData(":memory:"));
    let gagalkan = true;
    // Repo palsu: transaksi asli, tetapi peristiwa diberi jenis yang ditolak CHECK di DB,
    // jadi langkah kedua transaksi gagal setelah perangkat sempat disisipkan.
    app = bangunAplikasi({
      repo: {
        ...repo,
        tambahPerangkatDenganPeristiwa: (p, peristiwa) =>
          repo.tambahPerangkatDenganPeristiwa(
            p,
            gagalkan ? { ...peristiwa, jenis: "bukan_jenis" as never } : peristiwa,
          ),
      },
      konfigurasi: bacaKonfigurasi({ TEACHER_PASSWORD: SANDI }),
      jam: () => AWAL,
    });
    repo.buatSesi({ id: SESI, kode: KODE, judul: "Kelas IoT", dibuat_pada: AWAL });
    const res = await gabung();
    expect(res.statusCode).toBe(500);
    expect(repo.hitungPerangkat(SESI, "hp")).toBe(0); // tidak ada perangkat hantu
    expect(repo.peristiwaTerbaru(SESI, 10)).toEqual([]);
    gagalkan = false;
    const lagi = await gabung();
    expect(lagi.statusCode).toBe(201);
    expect(lagi.json().nickname).toBe("Rina"); // nama tidak tersandera percobaan yang gagal
  });
});
