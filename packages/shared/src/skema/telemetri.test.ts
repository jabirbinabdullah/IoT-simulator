import { describe, expect, it } from "vitest";
import { UKURAN_MAKS_PAYLOAD } from "../konstanta.js";
import { skemaTelemetri } from "./telemetri.js";

/** Contoh persis dari docs/skema-pesan.md §1. */
const CONTOH = {
  v: 1,
  seq: 128,
  ts: 1764480000000,
  window_ms: 2000,
  n: 104,
  activity: "jalan",
  confidence: 0.82,
  steps: 4,
  jumps: 0,
  mag_mean: 10.41,
  mag_std: 1.93,
  dom_freq_hz: 1.84,
  peak_g: 1.42,
  min_g: 0.71,
  battery: 0.71,
  bytes_raw: 4992,
};

const ubah = (p: Record<string, unknown>) => ({ ...CONTOH, ...p });
const lolos = (x: unknown) => skemaTelemetri.safeParse(x).success;

describe("skema telemetri", () => {
  it("menerima contoh dari dokumen", () => {
    expect(lolos(CONTOH)).toBe(true);
  });

  it("ukuran contoh di bawah batas payload 1 KB", () => {
    expect(JSON.stringify(CONTOH).length).toBeLessThan(UKURAN_MAKS_PAYLOAD);
    expect(new TextEncoder().encode(JSON.stringify(CONTOH)).length).toBeLessThan(UKURAN_MAKS_PAYLOAD);
  });

  it("menolak field asing", () => {
    expect(lolos(ubah({ extra: 1 }))).toBe(false);
    expect(lolos(ubah({ raw: [1, 2, 3] }))).toBe(false);
  });

  it("menolak jika ada field wajib yang hilang", () => {
    for (const kunci of Object.keys(CONTOH)) {
      const salinan: Record<string, unknown> = { ...CONTOH };
      delete salinan[kunci];
      expect(lolos(salinan), `tanpa ${kunci}`).toBe(false);
    }
  });

  describe("batas nilai (tepi)", () => {
    const kasus: Array<[string, number[], number[]]> = [
      // [field, nilai lolos, nilai ditolak]
      ["window_ms", [500, 5000], [499, 5001]],
      ["n", [1, 1000], [0, 1001]],
      ["confidence", [0, 1], [-0.01, 1.01]],
      ["steps", [0, 50], [-1, 51]],
      ["jumps", [0, 20], [-1, 21]],
      ["mag_mean", [0, 200], [-0.01, 200.01]],
      ["mag_std", [0, 200], [-0.01, 200.01]],
      ["dom_freq_hz", [0, 25], [-0.01, 25.01]],
      ["peak_g", [0, 20], [-0.01, 20.01]],
      ["battery", [0, 1], [-0.01, 1.01]],
      ["bytes_raw", [0, 100000], [-1, 100001]],
      ["seq", [0, 2 ** 31], [-1]],
      ["ts", [0, 1764480000000], [-1]],
    ];
    for (const [field, ok, buruk] of kasus) {
      for (const nilai of ok) {
        it(`${field} = ${nilai} diterima`, () => {
          // min_g dijaga agar tidak melanggar aturan min_g <= peak_g
          const dasar = field === "peak_g" ? { min_g: 0 } : {};
          expect(lolos(ubah({ ...dasar, [field]: nilai }))).toBe(true);
        });
      }
      for (const nilai of buruk) {
        it(`${field} = ${nilai} ditolak`, () => {
          expect(lolos(ubah({ [field]: nilai }))).toBe(false);
        });
      }
    }

    it("min_g di batas 0 dan 20 diterima, di luar batas ditolak", () => {
      expect(lolos(ubah({ min_g: 0 }))).toBe(true);
      expect(lolos(ubah({ min_g: -0.01 }))).toBe(false);
      expect(lolos(ubah({ peak_g: 20, min_g: 20 }))).toBe(true);
      expect(lolos(ubah({ peak_g: 20, min_g: 20.01 }))).toBe(false);
    });
  });

  describe("tipe salah", () => {
    it("menolak angka yang ditulis sebagai string", () => {
      expect(lolos(ubah({ seq: "128" }))).toBe(false);
      expect(lolos(ubah({ confidence: "0.5" }))).toBe(false);
      expect(lolos(ubah({ ts: "1764480000000" }))).toBe(false);
    });

    it("menolak pecahan untuk field bilangan bulat", () => {
      expect(lolos(ubah({ seq: 1.5 }))).toBe(false);
      expect(lolos(ubah({ steps: 2.5 }))).toBe(false);
      expect(lolos(ubah({ n: 100.1 }))).toBe(false);
      expect(lolos(ubah({ window_ms: 2000.5 }))).toBe(false);
      expect(lolos(ubah({ bytes_raw: 10.5 }))).toBe(false);
    });

    it("menolak NaN dan Infinity", () => {
      for (const field of ["confidence", "mag_mean", "mag_std", "dom_freq_hz", "peak_g", "battery"]) {
        expect(lolos(ubah({ [field]: Number.NaN })), `${field} NaN`).toBe(false);
        expect(lolos(ubah({ [field]: Number.POSITIVE_INFINITY })), `${field} +Inf`).toBe(false);
        expect(lolos(ubah({ [field]: Number.NEGATIVE_INFINITY })), `${field} -Inf`).toBe(false);
      }
      expect(lolos(ubah({ seq: Number.NaN }))).toBe(false);
      expect(lolos(ubah({ ts: Number.POSITIVE_INFINITY }))).toBe(false);
    });

    it("menolak null pada field yang tidak boleh null", () => {
      for (const field of ["seq", "ts", "n", "activity", "confidence", "steps", "mag_mean", "peak_g", "bytes_raw"]) {
        expect(lolos(ubah({ [field]: null })), field).toBe(false);
      }
    });

    it("menolak v selain 1", () => {
      expect(lolos(ubah({ v: 2 }))).toBe(false);
      expect(lolos(ubah({ v: 0 }))).toBe(false);
      expect(lolos(ubah({ v: "1" }))).toBe(false);
    });

    it("menolak activity yang tidak dikenal", () => {
      expect(lolos(ubah({ activity: "terbang" }))).toBe(false);
      expect(lolos(ubah({ activity: "JALAN" }))).toBe(false);
      expect(lolos(ubah({ activity: "" }))).toBe(false);
    });

    it("menerima kelima nilai activity yang sah", () => {
      for (const a of ["diam", "jalan", "lari", "lompat", "tidak_diketahui"]) {
        expect(lolos(ubah({ activity: a })), a).toBe(true);
      }
    });

    it("menolak masukan yang bukan objek", () => {
      for (const x of [null, undefined, 42, "teks", [], [CONTOH]]) {
        expect(lolos(x)).toBe(false);
      }
    });
  });

  describe("kasus khusus", () => {
    it("menerima battery null (browser tanpa dukungan, mis. iOS)", () => {
      expect(lolos(ubah({ battery: null }))).toBe(true);
    });

    it("menolak battery yang hilang (harus eksplisit null)", () => {
      const salinan: Record<string, unknown> = { ...CONTOH };
      delete salinan.battery;
      expect(lolos(salinan)).toBe(false);
    });

    it("menolak min_g lebih besar dari peak_g", () => {
      expect(lolos(ubah({ min_g: 1.5, peak_g: 1.42 }))).toBe(false);
    });

    it("menerima min_g sama dengan peak_g", () => {
      expect(lolos(ubah({ min_g: 1.0, peak_g: 1.0 }))).toBe(true);
    });
  });
});
