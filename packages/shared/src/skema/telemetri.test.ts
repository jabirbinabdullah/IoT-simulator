import { describe, expect, it } from "vitest";
import { UKURAN_MAKS_PAYLOAD } from "../konstanta.js";
import { PipelineEdge } from "../edge/pipeline.js";
import { AKTIVITAS_SINTETIS, buatSinyal } from "../edge/sinyal.js";
import { langkahMaks, lompatanMaks, skemaTelemetri } from "./telemetri.js";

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
    const DASAR_TEPI: Record<string, object> = {
      peak_g: { min_g: 0 },
      window_ms: { steps: 0 }, // jendela 500 ms → paling banyak 2 langkah
      steps: { window_ms: 5000 },
      jumps: { window_ms: 5000, activity: "lompat", steps: 0 },
    };
    const kasus: Array<[string, number[], number[]]> = [
      // [field, nilai lolos, nilai ditolak]
      ["window_ms", [500, 5000], [499, 5001]],
      ["n", [1, 1000], [0, 1001]],
      ["confidence", [0, 1], [-0.01, 1.01]],
      // steps/jumps: batas atas yang benar-benar tercapai ditentukan aturan kewajaran (2.9, C1):
      // jendela 5000 ms → steps ≤ 5000/250 = 20, jumps ≤ ⌈5000/300⌉ = 17
      ["steps", [0, 20], [-1, 21]],
      ["jumps", [0, 17], [-1, 18]],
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
          // field lain dijaga agar tidak melanggar aturan min_g <= peak_g dan aturan kewajaran C1
          const dasar = DASAR_TEPI[field] ?? {};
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
        // lompat/tidak_diketahui wajib steps = 0 (aturan kewajaran C1)
        expect(lolos(ubah({ activity: a, steps: 0 })), a).toBe(true);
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

describe("skema telemetri: aturan kewajaran (review 2.9)", () => {
  const TEPI = [
    [500, 2, 2],
    [2000, 8, 7],
    [2100, 9, 7],
    [5000, 20, 17],
  ] as const;

  it.each(TEPI)("window_ms %i: langkahMaks %i dan lompatanMaks %i", (w, langkah, lompat) => {
    expect(langkahMaks(w)).toBe(langkah);
    expect(lompatanMaks(w)).toBe(lompat);
  });

  it.each(TEPI)("window_ms %i: menerima tepat di batas, menolak satu di atasnya", (w, langkah, lompat) => {
    expect(lolos(ubah({ window_ms: w, activity: "jalan", steps: langkah, jumps: 0 }))).toBe(true);
    expect(lolos(ubah({ window_ms: w, activity: "jalan", steps: langkah + 1, jumps: 0 }))).toBe(false);
    expect(lolos(ubah({ window_ms: w, activity: "lompat", steps: 0, jumps: lompat }))).toBe(true);
    expect(lolos(ubah({ window_ms: w, activity: "lompat", steps: 0, jumps: lompat + 1 }))).toBe(false);
  });

  it("menolak pesan curang window_ms 500 dengan steps 50, galat di path steps", () => {
    const h = skemaTelemetri.safeParse(ubah({ window_ms: 500, steps: 50 }));
    expect(h.success).toBe(false);
    expect(h.error!.issues.some((i) => i.path.join(".") === "steps")).toBe(true);
  });

  it("menolak jumps terlalu banyak dengan path jumps", () => {
    const h = skemaTelemetri.safeParse(ubah({ window_ms: 500, activity: "lompat", steps: 0, jumps: 20 }));
    expect(h.success).toBe(false);
    expect(h.error!.issues.some((i) => i.path.join(".") === "jumps")).toBe(true);
  });

  it.each(["lompat", "tidak_diketahui"])("menolak steps > 0 bila activity %s", (a) => {
    expect(lolos(ubah({ activity: a, steps: 1, jumps: 0 }))).toBe(false);
    expect(lolos(ubah({ activity: a, steps: 0, jumps: 0 }))).toBe(true);
  });

  it.each(["diam", "jalan", "lari", "tidak_diketahui"])("menolak jumps > 0 bila activity %s", (a) => {
    expect(lolos(ubah({ activity: a, steps: 0, jumps: 1 }))).toBe(false);
  });

  it("menerima jumps > 0 bila activity lompat", () => {
    expect(lolos(ubah({ activity: "lompat", steps: 0, jumps: 3 }))).toBe(true);
  });

  it("menerima steps > 0 untuk diam, jalan, dan lari", () => {
    for (const a of ["diam", "jalan", "lari"]) expect(lolos(ubah({ activity: a, steps: 2, jumps: 0 })), a).toBe(true);
  });

  it("semua telemetri keluaran PipelineEdge pada sinyal sintetis lolos skema baru", () => {
    let jumlah = 0;
    for (const aktivitas of AKTIVITAS_SINTETIS) {
      for (const benih of [1, 2, 3, 4, 5]) {
        for (const w of [500, 2000, 5000]) {
          const pipa = new PipelineEdge({ window_ms: w });
          const { sampel } = buatSinyal({ aktivitas, benih, t0: 1764480000000, durasi_ms: 12050 });
          for (const x of sampel) {
            const h = pipa.tambah(x);
            if (!h) continue;
            jumlah++;
            const r = skemaTelemetri.safeParse(h.telemetri);
            expect(r.success, `${aktivitas}/${benih}/${w}: ${JSON.stringify(r.error?.issues)}`).toBe(true);
          }
        }
      }
    }
    expect(jumlah).toBeGreaterThan(100);
  });
});
