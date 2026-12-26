/**
 * Tes kontrak (tahap 5.2): kirimGabung milik aplikasi HP terhadap rute asli, supaya bentuk
 * pesan kedua sisi tidak bisa berbeda diam-diam.
 */
import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { ambilJudulSesi, kirimGabung, type IsianGabung } from "../../../web/src/gabung/kirim-gabung.js";
import { bangunAplikasi } from "../aplikasi.js";
import { bukaBasisData } from "../db/basisdata.js";
import { buatRepositori } from "../db/repositori.js";
import { bacaKonfigurasi } from "../konfigurasi.js";
import { StatusJoin } from "../status-join.js";

const AWAL = 1_764_480_000_000;
const ISIAN: IsianGabung = { code: "abc234", nickname: "Rina ", platform: "android" };

let app: FastifyInstance;
afterEach(async () => {
  await app?.close();
});

function siapkan() {
  const repo = buatRepositori(bukaBasisData(":memory:"));
  const statusJoin = new StatusJoin();
  app = bangunAplikasi({
    repo,
    konfigurasi: bacaKonfigurasi({ TEACHER_PASSWORD: "kata-sandi-dosen-kuat" }),
    jam: () => AWAL,
    statusJoin,
  });
  repo.buatSesi({ id: "sesi0001", kode: "ABC234", judul: "Kelas IoT", dibuat_pada: AWAL });
  return { repo, statusJoin };
}

/** fetch tiruan yang meneruskan permintaan ke aplikasi Fastify tanpa membuka port. */
const ambil = (async (url: string, opsi: RequestInit = {}) => {
  const balasan = await app.inject({
    method: (opsi.method ?? "GET") as "GET" | "POST",
    url,
    headers: opsi.headers as Record<string, string> | undefined,
    payload: opsi.body as string | undefined,
  });
  return new Response(balasan.body, {
    status: balasan.statusCode,
    headers: balasan.headers as Record<string, string>,
  });
}) as typeof fetch;

const gabung = (isian: Partial<IsianGabung> = {}) =>
  kirimGabung({ ...ISIAN, ...isian }, { ambil, jam: () => AWAL - 3000 });

describe("kontrak gabung: aplikasi HP ↔ server", () => {
  it("berhasil; nama kembar mendapat angka; selisih jam dihitung", async () => {
    siapkan();
    expect(await gabung()).toMatchObject({
      ok: true,
      kode: "ABC234",
      selisihJamMs: 3000,
      jawaban: { nickname: "Rina", session_title: "Kelas IoT", mqtt_path: "/mqtt" },
    });
    expect(await gabung()).toMatchObject({ ok: true, jawaban: { nickname: "Rina2" } });
  });

  it("kode salah", async () => {
    siapkan();
    expect(await gabung({ code: "ZZZ999" })).toMatchObject({ ok: false, galat: "kode_tidak_ditemukan" });
  });

  it("join dikunci", async () => {
    const { statusJoin } = siapkan();
    statusJoin.atur("sesi0001", true);
    expect(await gabung()).toMatchObject({ ok: false, galat: "join_dikunci" });
  });

  it("nama tidak pantas menandai bidang nama", async () => {
    siapkan();
    expect(await gabung({ nickname: "anjing" })).toMatchObject({
      ok: false,
      galat: "nama_tidak_pantas",
      bidang: ["nickname"],
    });
  });

  it("batas laju memberi lama tunggu dari Retry-After", async () => {
    siapkan();
    for (let i = 0; i < 150; i++) await gabung({ code: "ZZZ999" });
    const hasil = await gabung();
    expect(hasil).toMatchObject({ ok: false, galat: "terlalu_sering" });
    expect(!hasil.ok && hasil.tungguDtk).toBeGreaterThan(0);
  });

  it("judul sesi terbaca dari /api/info", async () => {
    siapkan();
    expect(await ambilJudulSesi(ambil)).toBe("Kelas IoT");
  });
});
