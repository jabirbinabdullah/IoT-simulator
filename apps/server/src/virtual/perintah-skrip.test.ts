/**
 * Tes tugas 4.3: perintah `npm run virtual`, terhadap aplikasi sungguhan lewat app.inject()
 * (tanpa membuka port).
 */
import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { bangunAplikasi } from "../aplikasi.js";
import { bukaBasisData } from "../db/basisdata.js";
import { buatRepositori } from "../db/repositori.js";
import { bacaKonfigurasi } from "../konfigurasi.js";
import { jalankanPerintahVirtual, memakaiProxy } from "./perintah-skrip.js";

const SANDI = "kata-sandi-uji-panjang";
const SESI = "sesi0001";

let app: FastifyInstance | null = null;
afterEach(async () => {
  await app?.close();
  app = null;
});

async function siapkan(opsi: { tanpaSesi?: boolean } = {}) {
  const jam = { t: 1_800_000_000_000 };
  const repo = buatRepositori(bukaBasisData(":memory:"));
  if (!opsi.tanpaSesi) repo.buatSesi({ id: SESI, kode: "ABCDEF", judul: "Pertemuan 5", dibuat_pada: jam.t });
  app = bangunAplikasi({ repo, konfigurasi: bacaKonfigurasi({ TEACHER_PASSWORD: SANDI }), jam: () => jam.t });
  await app.ready();

  const permintaan: { method: string; url: string; redirect: RequestInit["redirect"] }[] = [];
  const ambil = (async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    permintaan.push({ method, url, redirect: init.redirect });
    const u = new URL(url);
    const j = await app!.inject({
      method: method as "GET",
      url: u.pathname,
      headers: init.headers as Record<string, string>,
      ...(init.body ? { payload: init.body as string } : {}),
    });
    const headers = new Headers();
    for (const c of [j.headers["set-cookie"] ?? []].flat()) headers.append("set-cookie", c);
    if (j.headers["retry-after"]) headers.set("retry-after", String(j.headers["retry-after"]));
    return new Response(j.statusCode === 204 ? null : j.payload, { status: j.statusCode, headers });
  }) as typeof fetch;

  const keluaran: string[] = [];
  const jalankan = (argumen: string[], ubah: { kataSandi?: string; ambil?: typeof fetch } = {}) => {
    keluaran.length = 0;
    return jalankanPerintahVirtual(argumen, {
      port: 3000,
      kataSandi: ubah.kataSandi ?? SANDI,
      ambil: ubah.ambil ?? ambil,
      tulis: (b) => keluaran.push(b),
    });
  };
  const teks = () => keluaran.join("\n");
  return { jam, repo, permintaan, jalankan, teks, ambilAsli: ambil };
}

describe("npm run virtual", () => {
  it("tambah → status → hapus, lalu logout", async () => {
    const env = await siapkan();
    expect(await env.jalankan(["tambah", "25"])).toBe(0);
    expect(env.teks()).toContain("25 perangkat virtual dibuat");
    expect(env.repo.idVirtualAktif(SESI)).toHaveLength(25);
    expect(env.permintaan.at(-1)!.url).toBe("http://127.0.0.1:3000/api/dosen/logout");

    expect(await env.jalankan(["status"])).toBe(0);
    expect(env.teks()).toContain("Pertemuan 5");
    expect(env.teks()).toContain("ABCDEF");
    expect(env.teks()).toContain("virtual: 25 (online 0)");
    expect(env.teks()).toContain("HP: 0 (online 0)");

    env.jam.t += 2000;
    expect(await env.jalankan(["hapus"])).toBe(0);
    expect(env.teks()).toContain("25 perangkat virtual dihapus");
    expect(env.repo.idVirtualAktif(SESI)).toHaveLength(0);
  });

  it("K1: cookie dosen diambil menurut namanya, walau ada cookie lain di depannya", async () => {
    const env = await siapkan();
    const asli = env.ambilAsli;
    const ambil = (async (url: string, init?: RequestInit) => {
      const r = await asli(url, init);
      if (!url.endsWith("/api/dosen/login")) return r;
      const h = new Headers();
      h.append("set-cookie", "lain=1; Path=/");
      for (const c of r.headers.getSetCookie()) h.append("set-cookie", c);
      return new Response(null, { status: r.status, headers: h });
    }) as typeof fetch;
    expect(await env.jalankan(["status"], { ambil })).toBe(0);
    expect(env.teks()).toContain("Pertemuan 5");
  });

  it("K1: login berhasil tanpa cookie dosen → pesan jelas, kode keluar 1", async () => {
    const env = await siapkan();
    const asli = env.ambilAsli;
    const ambil = (async (url: string, init?: RequestInit) => {
      const r = await asli(url, init);
      return url.endsWith("/api/dosen/login") ? new Response(null, { status: r.status }) : r;
    }) as typeof fetch;
    expect(await env.jalankan(["status"], { ambil })).toBe(1);
    expect(env.teks()).toContain("cookie dosen tidak diterima");
  });

  it("hanya berbicara ke 127.0.0.1 dan tidak mengikuti pengalihan", async () => {
    const env = await siapkan();
    await env.jalankan(["status"]);
    expect(env.permintaan.length).toBeGreaterThanOrEqual(4);
    for (const p of env.permintaan) {
      expect(p.url.startsWith("http://127.0.0.1:3000/api/")).toBe(true);
      expect(p.redirect).toBe("error");
    }
  });

  it.each([
    [[]],
    [["tambah"]],
    [["tambah", "0"]],
    [["tambah", "1001"]],
    [["tambah", "2.5"]],
    [["tambah", "10x"]],
    [["tambah", "10", "lagi"]],
    [["hapus", "semua"]],
    [["sesi"]],
    [["sesi", "Pertemuan", "6"]],
    [["lain"]],
  ])("argumen salah %j → cara pakai, tanpa permintaan apa pun", async (argumen) => {
    const env = await siapkan();
    expect(await env.jalankan(argumen)).toBe(2);
    expect(env.teks()).toContain("npm run virtual -- tambah");
    expect(env.permintaan).toHaveLength(0);
  });

  it("tanpa sesi aktif → pesan jelas, beserta cara membuat sesi", async () => {
    const env = await siapkan({ tanpaSesi: true });
    expect(await env.jalankan(["tambah", "5"])).toBe(1);
    expect(env.teks()).toContain("Belum ada sesi aktif");
    expect(env.teks()).toContain("npm run virtual -- sesi");
  });

  it("sesi → membuat sesi aktif, mencetak judul dan kode gabung, lalu logout", async () => {
    const env = await siapkan({ tanpaSesi: true });
    expect(await env.jalankan(["sesi", "Pertemuan 6"])).toBe(0);
    const [sesi] = env.repo.daftarSesiAktif();
    expect(sesi!.judul).toBe("Pertemuan 6");
    expect(env.teks()).toContain(`Sesi "Pertemuan 6" dibuat. Kode gabung: ${sesi!.kode}`);
    expect(env.permintaan.at(-1)!.url).toBe("http://127.0.0.1:3000/api/dosen/logout");

    // Sesi baru langsung bisa dipakai perintah lain.
    expect(await env.jalankan(["tambah", "3"])).toBe(0);
    expect(env.repo.idVirtualAktif(sesi!.id)).toHaveLength(3);
  });

  it("sesi saat masih ada sesi aktif → ditolak, tidak ada sesi tambahan", async () => {
    const env = await siapkan();
    expect(await env.jalankan(["sesi", "Lagi"])).toBe(1);
    expect(env.teks()).toContain("Masih ada sesi aktif");
    expect(env.repo.daftarSesi()).toHaveLength(1);
  });

  it.each([[""], ["   "], ["x".repeat(81)], ["a\nb"]])(
    "sesi dengan judul tidak sah %j → pesan jelas, tanpa permintaan apa pun",
    async (judul) => {
      const env = await siapkan({ tanpaSesi: true });
      expect(await env.jalankan(["sesi", judul])).toBe(2);
      expect(env.teks()).toContain("Judul sesi");
      expect(env.permintaan).toHaveLength(0);
    },
  );

  it("kata sandi salah → pesan jelas, kata sandi tidak tercetak", async () => {
    const env = await siapkan();
    expect(await env.jalankan(["status"], { kataSandi: "sandi-yang-salah-sekali" })).toBe(1);
    expect(env.teks()).toContain("Login ditolak");
    expect(env.teks()).not.toContain("sandi-yang-salah-sekali");
  });

  it("batas virtual dan terlalu sering dijelaskan", async () => {
    const env = await siapkan();
    expect(await env.jalankan(["tambah", "1000"])).toBe(0);
    expect(await env.jalankan(["hapus"])).toBe(1);
    expect(env.teks()).toMatch(/Terlalu sering.*1 detik/);
    env.jam.t += 2000;
    expect(await env.jalankan(["tambah", "1"])).toBe(1);
    expect(env.teks()).toContain("Batas perangkat virtual");
  });

  it("server tidak menyala → pesan jelas, tanpa jejak tumpukan", async () => {
    const env = await siapkan();
    const mati = (async () => {
      throw new TypeError("fetch failed");
    }) as typeof fetch;
    expect(await env.jalankan(["status"], { ambil: mati })).toBe(1);
    expect(env.teks()).toContain("Server tidak bisa dihubungi di http://127.0.0.1:3000");
    expect(env.teks()).not.toContain("TypeError");
  });

  it.each([
    ["halaman biasa", () => new Response("<html></html>", { status: 200 })],
    ["JSON lain", () => new Response(JSON.stringify({ ok: true }), { status: 200 })],
    ["404", () => new Response("tidak ada", { status: 404 })],
  ])("yang menjawab di port itu bukan server kelas (%s) → kata sandi tidak dikirim", async (_nama, jawab) => {
    const env = await siapkan();
    const terkirim: string[] = [];
    const lain = (async (url: string, init: RequestInit = {}) => {
      terkirim.push(`${url} ${String(init.body ?? "")}`);
      return jawab();
    }) as typeof fetch;
    expect(await env.jalankan(["status"], { ambil: lain })).toBe(1);
    expect(terkirim).toHaveLength(1);
    expect(terkirim[0]).not.toContain(SANDI);
    expect(env.teks()).toContain("bukan server kelas");
  });

  /** Server palsu yang lolos pemeriksaan /api/info; jawaban lain ditentukan tes. */
  const palsu = (sesi: () => Response) =>
    (async (url: string) => {
      if (url.endsWith("/api/info")) {
        return new Response(JSON.stringify({ session_title: null, public_url: null, server_time: 1_800_000_000_000 }));
      }
      if (url.endsWith("/login")) {
        return new Response(null, { status: 204, headers: { "set-cookie": "dosen=tiruan; Path=/; HttpOnly" } });
      }
      if (url.endsWith("/logout")) return new Response(null, { status: 204 });
      return sesi();
    }) as typeof fetch;

  it.each([
    ["isi bukan daftar", () => new Response(JSON.stringify({ aneh: 1 }))],
    [
      "isi terputus saat dibaca",
      () =>
        new Response(
          new ReadableStream({
            start(c) {
              c.error(new Error("putus"));
            },
          }),
        ),
    ],
  ])("jawaban rusak (%s) → pesan rapi, bukan jejak galat", async (_nama, jawab) => {
    const env = await siapkan();
    expect(await env.jalankan(["status"], { ambil: palsu(jawab) })).toBe(1);
    expect(env.teks()).toMatch(/Jawaban server tidak dikenali|Server tidak bisa dihubungi/);
  });

  it("karakter kendali dari server tidak diteruskan ke terminal", async () => {
    const env = await siapkan();
    const judul = "Kelas\u001b[2J\u202eA";
    const sesi = () => new Response(JSON.stringify([{ id: "x", title: judul, code: "K\u0007", status: "aktif" }]));
    await env.jalankan(["status"], { ambil: palsu(sesi) });
    expect(env.teks()).toContain('Sesi "Kelas[2JA" (kode K)');
    expect(env.teks()).not.toMatch(/[\u001b\u0007\u202e]/);
  });
});

describe("memakaiProxy", () => {
  it.each([
    [{ NODE_USE_ENV_PROXY: "1" }, []],
    [{ NODE_OPTIONS: "--max-old-space-size=256 --use-env-proxy" }, []],
    [{}, ["--use-env-proxy"]],
    [{ NODE_USE_ENV_PROXY: "true" }, []],
  ])("%j %j → ya", (env, argumenNode) => {
    expect(memakaiProxy(env, argumenNode)).toBe(true);
  });

  it("NODE_USE_ENV_PROXY=0 atau kosong berarti proxy mati (K2)", () => {
    expect(memakaiProxy({ NODE_USE_ENV_PROXY: "0" }, [])).toBe(false);
    expect(memakaiProxy({ NODE_USE_ENV_PROXY: "" }, [])).toBe(false);
  });

  it("tanpa pengaturan itu → tidak (variabel HTTP_PROXY saja tidak dipakai fetch)", () => {
    expect(memakaiProxy({ HTTP_PROXY: "http://proxy:8080", NODE_OPTIONS: "" }, ["--import", "tsx"])).toBe(false);
  });
});
