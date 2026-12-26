import { skemaStatus } from "@iot/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BATAS_GABUNG_MS, ambilJudulSesi, kirimGabung, jamMeleset } from "./kirim-gabung.js";

const ISIAN = { code: "k7p2qx", nickname: " Rina ", platform: "android" as const };
const JAWABAN = {
  device_id: "a8k2m9x0q1",
  token: "a".repeat(64),
  session_id: "s4n8w2p6",
  session_title: "IoT — Pertemuan 5",
  nickname: "Rina2",
  server_time: 1_764_480_000_000,
  mqtt_path: "/mqtt",
};

const jawab = (status: number, isi: unknown, header: Record<string, string> = {}) =>
  new Response(typeof isi === "string" ? isi : JSON.stringify(isi), { status, headers: header });

const ambilTetap = (balasan: () => Response) => vi.fn(async () => balasan()) as unknown as typeof fetch;

/** Jam yang memberi nilai berurutan: saat kirim, lalu saat terima. */
const jamUrut = (...waktu: number[]) => () => waktu.shift()!;

afterEach(() => vi.useRealTimers());

describe("kirimGabung: berhasil", () => {
  it("mengirim isian yang sudah dirapikan ke POST /api/join", async () => {
    const ambil = vi.fn(async () => jawab(201, JAWABAN));
    await kirimGabung(ISIAN, { ambil: ambil as unknown as typeof fetch });
    const [url, opsi] = ambil.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/join");
    expect(opsi.method).toBe("POST");
    expect(opsi.headers).toEqual({ "Content-Type": "application/json" });
    expect(JSON.parse(opsi.body as string)).toEqual({ code: "K7P2QX", nickname: "Rina", platform: "android" });
  });

  it("mengembalikan jawaban server dan kode yang sudah dinormalkan", async () => {
    const hasil = await kirimGabung(ISIAN, { ambil: ambilTetap(() => jawab(201, JAWABAN)) });
    expect(hasil).toMatchObject({ ok: true, kode: "K7P2QX", jawaban: JAWABAN });
  });

  it.each([
    ["HP lebih lambat 5 dtk", -5_000, 5_000],
    ["HP lebih cepat 5 dtk", 5_000, -5_000],
  ])("selisih jam = server − titik tengah pulang-pergi (%s)", async (_nama, geser, selisih) => {
    const tengah = JAWABAN.server_time + geser;
    const hasil = await kirimGabung(ISIAN, {
      ambil: ambilTetap(() => jawab(201, JAWABAN)),
      jam: jamUrut(tengah - 100, tengah + 101),
    });
    expect(hasil.ok && hasil.selisihJamMs).toBe(Math.round(selisih - 0.5));
  });

  it("selisih jam yang tidak masuk akal dipotong supaya lolos skema status", async () => {
    const hasil = await kirimGabung(ISIAN, { ambil: ambilTetap(() => jawab(201, JAWABAN)), jam: () => 0 });
    expect(hasil.ok && hasil.selisihJamMs).toBe(86_400_000);
    expect(skemaStatus.safeParse({ v: 1, state: "online", ts: 1_764_480_000_000, clock_offset_ms: hasil.ok && hasil.selisihJamMs }).success).toBe(true);
  });
});

describe("kirimGabung: isian salah tidak dikirim", () => {
  it.each([
    [{ ...ISIAN, code: "12" }, ["code"]],
    [{ ...ISIAN, nickname: "a" }, ["nickname"]],
    [{ ...ISIAN, code: "", nickname: "" }, ["code", "nickname"]],
  ])("%j", async (isian, bidang) => {
    const ambil = vi.fn();
    const hasil = await kirimGabung(isian, { ambil: ambil as unknown as typeof fetch });
    expect(hasil).toMatchObject({ ok: false, galat: "permintaan_tidak_valid", bidang });
    expect(ambil).not.toHaveBeenCalled();
  });
});

describe("kirimGabung: galat dari server", () => {
  it.each([
    [400, "permintaan_tidak_valid", "Periksa isian kode dan nama."],
    [400, "nama_tidak_pantas", "Nama ini tidak bisa dipakai, pilih nama lain."],
    [403, "join_dikunci", "Join sedang ditutup dosen."],
    [403, "sesi_penuh", "Sesi sudah penuh. Beri tahu dosen."],
    [404, "kode_tidak_ditemukan", "Kode tidak ditemukan atau sesinya sudah selesai."],
    [409, "nama_dipakai", "Nama sudah dipakai. Pilih nama lain."],
    [500, "kesalahan_server", "Server bermasalah. Coba lagi."],
    [415, "tipe_tidak_didukung", "Gagal bergabung. Coba lagi."],
  ])("%i %s", async (status, error, pesan) => {
    const hasil = await kirimGabung(ISIAN, { ambil: ambilTetap(() => jawab(status, { error })) });
    expect(hasil).toMatchObject({ ok: false, galat: error, pesan });
  });

  it("menandai bidang yang disebut server, hanya yang dikenal", async () => {
    const isi = { error: "permintaan_tidak_valid", fields: ["code", "platform"] };
    const hasil = await kirimGabung(ISIAN, { ambil: ambilTetap(() => jawab(400, isi)) });
    expect(hasil).toMatchObject({ ok: false, bidang: ["code"] });
  });

  it.each([
    [{ "Retry-After": "12" }, 12],
    [{ "Retry-After": "3600" }, 3600],
    [{}, 10],
    [{ "Retry-After": "besok" }, 10],
    [{ "Retry-After": "0" }, 10],
    [{ "Retry-After": "999999" }, 3600],
  ] as [Record<string, string>, number][])("429 dengan header %j: tunggu %i detik", async (header, detik) => {
    const hasil = await kirimGabung(ISIAN, {
      ambil: ambilTetap(() => jawab(429, { error: "terlalu_sering" }, header)),
    });
    expect(hasil).toMatchObject({
      ok: false,
      galat: "terlalu_sering",
      tungguDtk: detik,
      pesan: `Terlalu banyak percobaan. Coba lagi dalam ${detik} detik.`,
    });
  });

  it("429 bukan JSON (mis. dari proxy) tetap dibaca sebagai terlalu_sering", async () => {
    const hasil = await kirimGabung(ISIAN, { ambil: ambilTetap(() => jawab(429, "<html>")) });
    expect(hasil).toMatchObject({ ok: false, galat: "terlalu_sering", tungguDtk: 10 });
  });
});

describe("kirimGabung: jaringan dan jawaban rusak", () => {
  it.each([
    ["fetch gagal", () => Promise.reject(new TypeError("fetch failed"))],
    ["halaman HTML 502", async () => jawab(502, "<html>Bad gateway</html>")],
    ["201 bukan JSON", async () => jawab(201, "ok")],
  ])("%s → pesan jaringan", async (_nama, ambil) => {
    const hasil = await kirimGabung(ISIAN, { ambil: ambil as typeof fetch });
    expect(hasil).toMatchObject({ ok: false, galat: "jaringan" });
  });

  it.each([
    [201, { ...JAWABAN, token: "pendek" }],
    [201, null],
    [200, JAWABAN],
    [503, { pesan: "tanpa kode" }],
  ])("jawaban %i %j yang tidak sesuai → gagal umum", async (status, isi) => {
    const hasil = await kirimGabung(ISIAN, { ambil: ambilTetap(() => jawab(status, isi)) });
    expect(hasil).toMatchObject({ ok: false, pesan: "Gagal bergabung. Coba lagi." });
  });

  it("menyerah setelah batas waktu bila server diam", async () => {
    vi.useFakeTimers();
    const ambil = ((_url: string, opsi: RequestInit) =>
      new Promise((_ya, tolak) => {
        opsi.signal!.addEventListener("abort", () => tolak(new Error("dibatalkan")));
      })) as unknown as typeof fetch;
    const janji = kirimGabung(ISIAN, { ambil });
    await vi.advanceTimersByTimeAsync(BATAS_GABUNG_MS);
    expect(await janji).toMatchObject({ ok: false, galat: "jaringan" });
  });

  it("batas waktu juga mencakup pembacaan isi jawaban", async () => {
    vi.useFakeTimers();
    const macet = { status: 201, headers: new Headers(), json: () => new Promise(() => {}) };
    const janji = kirimGabung(ISIAN, { ambil: (async () => macet) as unknown as typeof fetch });
    await vi.advanceTimersByTimeAsync(BATAS_GABUNG_MS);
    expect(await janji).toMatchObject({ ok: false, galat: "jaringan" });
  });

  it("batasnya 10 detik", () => expect(BATAS_GABUNG_MS).toBe(10_000));
});

describe("ambilJudulSesi", () => {
  const info = { session_title: "IoT — Pertemuan 5", public_url: null, server_time: 1_764_480_000_000 };

  it("mengembalikan judul dari GET /api/info", async () => {
    const ambil = vi.fn(async () => jawab(200, info));
    expect(await ambilJudulSesi(ambil as unknown as typeof fetch)).toBe(info.session_title);
    expect((ambil.mock.calls[0] as unknown[])[0]).toBe("/api/info");
  });

  it.each([
    ["tidak ada sesi", async () => jawab(200, { ...info, session_title: null })],
    ["jaringan putus", () => Promise.reject(new TypeError("fetch failed"))],
    ["jawaban rusak", async () => jawab(200, "<html>")],
    ["bentuk salah", async () => jawab(200, { judul: "x" })],
  ])("%s → null", async (_nama, ambil) => {
    expect(await ambilJudulSesi(ambil as typeof fetch)).toBeNull();
  });
});

describe("jamMeleset (peringatan \"Periksa jam HP\")", () => {
  it.each([
    [0, false],
    [86_399_999, false],
    [86_400_000, true],
    [-86_400_000, true],
  ])("selisih %d ms: %s", (selisih, hasil) => expect(jamMeleset(selisih)).toBe(hasil));
});
