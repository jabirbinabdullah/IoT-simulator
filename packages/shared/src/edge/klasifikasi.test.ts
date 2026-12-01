import { describe, expect, it } from "vitest";
import { AKTIVITAS, AMBANG, SKALA_KEYAKINAN } from "../konstanta.js";
import { skemaTelemetri } from "../skema/telemetri.js";
import { hitungFitur, type Fitur } from "./fitur.js";
import { PengumpulJendela } from "./jendela.js";
import { klasifikasi, URUTAN_KELAS } from "./klasifikasi.js";
import { DetektorLompatan } from "./lompatan.js";
import { buatSinyal, type OpsiSinyal, type Sampel } from "./sinyal.js";

const BENIH = Array.from({ length: 30 }, (_, i) => i + 1);

interface HasilJendela {
  aktivitas: string;
  confidence: number;
  lompatan: number;
  fitur: Fitur;
}

/** Jalankan pipeline edge penuh: jendela -> fitur -> detektor lompatan -> klasifikasi. */
function klasifikasiSinyal(sampel: readonly Sampel[], windowMs: number): HasilJendela[] {
  const pengumpul = new PengumpulJendela(windowMs);
  const detektor = new DetektorLompatan(); // satu detektor per sinyal
  const hasil: HasilJendela[] = [];
  for (const s of sampel) {
    const j = pengumpul.tambah(s);
    if (!j) continue;
    const fitur = hitungFitur(j.sampel);
    const lompatan = detektor.proses(j.sampel);
    const k = klasifikasi(fitur, lompatan);
    hasil.push({ aktivitas: k.aktivitas, confidence: k.confidence, lompatan, fitur });
  }
  return hasil;
}

const dariOpsi = (opsi: OpsiSinyal, windowMs = 2000) => klasifikasiSinyal(buatSinyal(opsi).sampel, windowMs);

/** Fitur buatan tangan; bawaan = jendela "netral" (1 g, tidak bergerak berirama). */
const fitur = (o: Partial<Fitur> = {}): Fitur => ({
  n: 100,
  mag_mean: 9.8,
  mag_std: 1.0,
  peak_g: 1.2,
  min_g: 0.9,
  dom_freq_hz: 0,
  dom_kejelasan: 0,
  bytes_raw: 4800,
  ...o,
});

/** Fitur seperti jalan yang jelas. */
const mirip = {
  jalan: (o: Partial<Fitur> = {}) => fitur({ mag_std: 1.8, dom_freq_hz: 1.8, dom_kejelasan: 0.95, ...o }),
  lari: (o: Partial<Fitur> = {}) => fitur({ mag_std: 3.5, dom_freq_hz: 2.8, dom_kejelasan: 0.95, ...o }),
};

describe("klasifikasi: akurasi pada sinyal sintetis (jendela 2000 ms, benih 1-30)", () => {
  const kasus: Array<[string, OpsiSinyal, string]> = [
    ["diam", { aktivitas: "diam", durasi_ms: 20_000 }, "diam"],
    ["jalan bawaan", { aktivitas: "jalan", durasi_ms: 20_000 }, "jalan"],
    ["lari bawaan", { aktivitas: "lari", durasi_ms: 20_000 }, "lari"],
    ["lompat bawaan", { aktivitas: "lompat", durasi_ms: 20_000 }, "lompat"],
    ["kocok", { aktivitas: "kocok", durasi_ms: 20_000 }, "tidak_diketahui"],
    ["jalan 1,2 Hz", { aktivitas: "jalan", durasi_ms: 20_000, frek_hz: 1.2 }, "jalan"],
    ["jalan 2,0 Hz", { aktivitas: "jalan", durasi_ms: 20_000, frek_hz: 2.0 }, "jalan"],
    ["jalan amplitudo 1,5", { aktivitas: "jalan", durasi_ms: 20_000, amplitudo: 1.5 }, "jalan"],
    ["lari 2,4 Hz", { aktivitas: "lari", durasi_ms: 20_000, frek_hz: 2.4 }, "lari"],
    ["lari 3,5 Hz", { aktivitas: "lari", durasi_ms: 20_000, frek_hz: 3.5 }, "lari"],
    ["lompat periode 1500 ms", { aktivitas: "lompat", durasi_ms: 20_000, periode_lompat_ms: 1500 }, "lompat"],
  ];

  it.each(kasus)("%s dikenali sebagai benar di 100%% jendela", (_nama, opsi, harapan) => {
    for (const benih of BENIH) {
      const hasil = dariOpsi({ ...opsi, benih });
      expect(hasil.length, `benih ${benih}`).toBeGreaterThan(0);
      for (const [i, h] of hasil.entries()) {
        expect(h.aktivitas, `benih ${benih} jendela ${i} (std ${h.fitur.mag_std}, frek ${h.fitur.dom_freq_hz})`).toBe(harapan);
      }
    }
  });

  it("lompat periode 2500 ms: jendela dengan lompatan terhitung berlabel lompat, tidak ada yang berlabel jalan atau lari", () => {
    let adaLompatan = 0;
    for (const benih of BENIH) {
      const hasil = dariOpsi({ aktivitas: "lompat", durasi_ms: 20_000, benih, periode_lompat_ms: 2500 });
      for (const [i, h] of hasil.entries()) {
        if (h.lompatan >= 1) {
          adaLompatan++;
          expect(h.aktivitas, `benih ${benih} jendela ${i}`).toBe("lompat");
        }
        expect(["jalan", "lari"], `benih ${benih} jendela ${i} berlabel ${h.aktivitas}`).not.toContain(h.aktivitas);
      }
    }
    expect(adaLompatan).toBeGreaterThan(0); // tes tidak kosong
  });
});

describe("klasifikasi: panjang jendela lain", () => {
  const kasus: Array<[string, OpsiSinyal, string]> = [
    ["jalan", { aktivitas: "jalan", durasi_ms: 20_000 }, "jalan"],
    ["lari", { aktivitas: "lari", durasi_ms: 20_000 }, "lari"],
    ["kocok", { aktivitas: "kocok", durasi_ms: 20_000 }, "tidak_diketahui"],
    ["lompat", { aktivitas: "lompat", durasi_ms: 20_000 }, "lompat"],
  ];

  for (const windowMs of [500, 5000]) {
    it.each(kasus)(`jendela ${windowMs} ms, %s: akurasi minimal 95%%`, (_nama, opsi, harapan) => {
      let benar = 0;
      let total = 0;
      for (const benih of BENIH) {
        for (const h of dariOpsi({ ...opsi, benih }, windowMs)) {
          total++;
          if (h.aktivitas === harapan) benar++;
        }
      }
      expect(total).toBeGreaterThan(0);
      expect(benar / total, `${benar}/${total}`).toBeGreaterThanOrEqual(0.95);
    });
  }
});

describe("klasifikasi: confidence pada sinyal sintetis", () => {
  const semua: Array<[string, OpsiSinyal]> = [
    ["diam", { aktivitas: "diam", durasi_ms: 20_000 }],
    ["jalan", { aktivitas: "jalan", durasi_ms: 20_000 }],
    ["lari", { aktivitas: "lari", durasi_ms: 20_000 }],
    ["lompat", { aktivitas: "lompat", durasi_ms: 20_000 }],
    ["kocok", { aktivitas: "kocok", durasi_ms: 20_000 }],
    ["jalan 1,2 Hz", { aktivitas: "jalan", durasi_ms: 20_000, frek_hz: 1.2 }],
    ["jalan 2,0 Hz", { aktivitas: "jalan", durasi_ms: 20_000, frek_hz: 2.0 }],
    ["jalan amplitudo 1,5", { aktivitas: "jalan", durasi_ms: 20_000, amplitudo: 1.5 }],
    ["lari 2,4 Hz", { aktivitas: "lari", durasi_ms: 20_000, frek_hz: 2.4 }],
    ["lari 3,5 Hz", { aktivitas: "lari", durasi_ms: 20_000, frek_hz: 3.5 }],
    ["lompat periode 1500", { aktivitas: "lompat", durasi_ms: 20_000, periode_lompat_ms: 1500 }],
    ["lompat periode 2500", { aktivitas: "lompat", durasi_ms: 20_000, periode_lompat_ms: 2500 }],
  ];

  it.each(semua)("%s: confidence selalu di [0, 1]", (_nama, opsi) => {
    for (const benih of BENIH) {
      for (const [i, h] of dariOpsi({ ...opsi, benih }).entries()) {
        expect(h.confidence, `benih ${benih} jendela ${i}`).toBeGreaterThanOrEqual(0);
        expect(h.confidence, `benih ${benih} jendela ${i}`).toBeLessThanOrEqual(1);
      }
    }
  });

  it.each(["diam", "jalan", "lari", "lompat"] as const)("kasus jelas %s bawaan: confidence di atas 0,7", (aktivitas) => {
    for (const benih of BENIH) {
      for (const [i, h] of dariOpsi({ aktivitas, durasi_ms: 20_000, benih }).entries()) {
        expect(h.confidence, `${aktivitas} benih ${benih} jendela ${i}`).toBeGreaterThan(0.7);
      }
    }
  });
});

describe("klasifikasi: aturan pada fitur buatan tangan (tepat di ambang)", () => {
  it("std tepat 0,6 dipilih diam dengan confidence 0,5", () => {
    const h = klasifikasi(fitur({ mag_std: AMBANG.diam.std_maks }), 0);
    expect(h.aktivitas).toBe("diam");
    expect(h.confidence).toBeCloseTo(0.5, 10);
  });

  it("std sedikit di atas 0,6 bukan diam", () => {
    expect(klasifikasi(fitur({ mag_std: 0.61 }), 0).aktivitas).not.toBe("diam");
  });

  it("jalan dengan frek 2,3 dan std 1,8 dipilih jalan dengan confidence 0,5", () => {
    const h = klasifikasi(mirip.jalan({ dom_freq_hz: 2.3 }), 0);
    expect(h.aktivitas).toBe("jalan");
    expect(h.confidence).toBeCloseTo(0.5, 10);
  });

  it("jalan tepat di frek 1,2 dan std tepat 0,8 dipilih jalan dengan confidence 0,5", () => {
    expect(klasifikasi(mirip.jalan({ dom_freq_hz: 1.2 }), 0).confidence).toBeCloseTo(0.5, 10);
    const h = klasifikasi(mirip.jalan({ mag_std: 0.8 }), 0);
    expect(h.aktivitas).toBe("jalan");
    expect(h.confidence).toBeCloseTo(0.5, 10);
  });

  it("lari dengan frek 2,3, std 4,0, kejelasan 1 dipilih lari dengan confidence 0,5", () => {
    const h = klasifikasi(fitur({ dom_freq_hz: 2.3, mag_std: 4.0, dom_kejelasan: 1 }), 0);
    expect(h.aktivitas).toBe("lari");
    expect(h.confidence).toBeCloseTo(0.5, 10);
  });

  it("lari dengan std tepat 3,0 dipilih lari; kejelasan tepat 0,5 masih dianggap berirama", () => {
    const a = klasifikasi(mirip.lari({ mag_std: 3.0 }), 0);
    expect(a.aktivitas).toBe("lari");
    expect(a.confidence).toBeCloseTo(0.5, 10);
    const b = klasifikasi(mirip.jalan({ dom_kejelasan: AMBANG.irama.kejelasan_min }), 0);
    expect(b.aktivitas).toBe("jalan");
    expect(b.confidence).toBeCloseTo(0.5, 10);
  });
});

describe("klasifikasi: rumus skor dan confidence", () => {
  it("jalan: skor = min semua syarat, confidence = 0,5 + 0,5 x min", () => {
    // irama (0.7-0.5)/0.5 = 0.4; frek min (1.5-1.2)/0.5 = 0.6; frek maks 1.6->1; std (1.0-0.8)/0.8 = 0.25
    const h = klasifikasi(fitur({ dom_freq_hz: 1.5, mag_std: 1.0, dom_kejelasan: 0.7 }), 0);
    expect(h.aktivitas).toBe("jalan");
    expect(h.skor.jalan).toBeCloseTo(0.25, 10);
    expect(h.confidence).toBeCloseTo(0.625, 10);
  });

  it("diam: skor = (0,6 - std) / 0,6", () => {
    const h = klasifikasi(fitur({ mag_std: 0.3 }), 0);
    expect(h.skor.diam).toBeCloseTo((AMBANG.diam.std_maks - 0.3) / SKALA_KEYAKINAN.std_diam, 10);
    expect(h.confidence).toBeCloseTo(0.75, 10);
  });

  it("lari: skor memakai skala std 1,0 dan frek 0,5", () => {
    // irama 0.9->1; frek (2.55-2.3)/0.5=0.5; std (3.4-3.0)/1.0=0.4
    const h = klasifikasi(fitur({ dom_freq_hz: 2.55, mag_std: 3.4, dom_kejelasan: 0.95 }), 0);
    expect(h.aktivitas).toBe("lari");
    expect(h.skor.lari).toBeCloseTo(0.4, 10);
    expect(h.confidence).toBeCloseTo(0.7, 10);
  });

  it("lompat dari fitur: min(melayang, puncak); melayang (0,4-0,1)/0,4 = 0,75; puncak (2,5-2)/2 = 0,25", () => {
    const h = klasifikasi(fitur({ min_g: 0.1, peak_g: 2.5 }), 0);
    expect(h.aktivitas).toBe("lompat");
    expect(h.skor.lompat).toBeCloseTo(0.25, 10);
    expect(h.confidence).toBeCloseTo(0.625, 10);
  });

  it("tidak_diketahui: confidence = 0,5 - 0,5 x skor kelas terdekat", () => {
    // frek 2.6 std 2.0 kejelasan 0.95: jalan terdekat, frek maks (2.3-2.6)/0.5 = -0.6
    const h = klasifikasi(fitur({ dom_freq_hz: 2.6, mag_std: 2.0, dom_kejelasan: 0.95 }), 0);
    expect(h.aktivitas).toBe("tidak_diketahui");
    expect(h.skor.jalan).toBeCloseTo(-0.6, 10);
    expect(h.confidence).toBeCloseTo(0.8, 10);
  });

  it("tidak_diketahui jauh dari semua kelas: confidence mendekati 1", () => {
    const h = klasifikasi(fitur({ mag_std: 2.0, dom_freq_hz: 7, dom_kejelasan: 0.05, min_g: 1, peak_g: 1.5 }), 0);
    expect(h.aktivitas).toBe("tidak_diketahui");
    expect(h.confidence).toBeCloseTo(1, 10);
  });

  it("skor selalu di [-1, 1] dan berisi tepat 4 kunci URUTAN_KELAS", () => {
    const nilai = [0, 0.3, 0.6, 1, 1.8, 2.3, 3, 5, 100];
    for (const mag_std of nilai) {
      for (const dom_freq_hz of [0, 1.2, 2.3, 5, 50]) {
        for (const dom_kejelasan of [0, 0.5, 1]) {
          for (const [min_g, peak_g] of [[1, 1], [0, 5], [0.35, 1.65], [0.1, 50]]) {
            for (const lompatan of [0, 2]) {
              const h = klasifikasi(fitur({ mag_std, dom_freq_hz, dom_kejelasan, min_g, peak_g }), lompatan);
              expect(Object.keys(h.skor).sort()).toEqual([...URUTAN_KELAS].sort());
              for (const k of URUTAN_KELAS) {
                expect(h.skor[k]).toBeGreaterThanOrEqual(-1);
                expect(h.skor[k]).toBeLessThanOrEqual(1);
              }
              expect(h.confidence).toBeGreaterThanOrEqual(0);
              expect(h.confidence).toBeLessThanOrEqual(1);
            }
          }
        }
      }
    }
  });

  it("URUTAN_KELAS berisi lompat, diam, lari, jalan menurut urutan cek", () => {
    expect([...URUTAN_KELAS]).toEqual(["lompat", "diam", "lari", "jalan"]);
  });
});

describe("klasifikasi: monoton (makin jauh dari ambang, confidence tidak turun)", () => {
  const tidakTurun = (nilai: number[]) => {
    for (let i = 1; i < nilai.length; i++) expect(nilai[i]!).toBeGreaterThanOrEqual(nilai[i - 1]! - 1e-12);
  };

  it("diam: std makin kecil", () => {
    tidakTurun([0.6, 0.5, 0.4, 0.3, 0.2, 0.1, 0].map((s) => klasifikasi(fitur({ mag_std: s }), 0).confidence));
  });

  it("jalan: std makin besar", () => {
    tidakTurun([0.8, 1.0, 1.2, 1.5, 1.8, 2.5].map((s) => klasifikasi(mirip.jalan({ mag_std: s }), 0).confidence));
  });

  it("jalan: kejelasan makin besar", () => {
    tidakTurun([0.5, 0.6, 0.7, 0.8, 0.9, 1].map((j) => klasifikasi(mirip.jalan({ dom_kejelasan: j }), 0).confidence));
  });

  it("jalan: frek makin jauh dari kedua batas (menuju 1,75 Hz)", () => {
    tidakTurun([1.2, 1.3, 1.5, 1.75].map((f) => klasifikasi(mirip.jalan({ dom_freq_hz: f }), 0).confidence));
    tidakTurun([2.3, 2.2, 2.0, 1.75].map((f) => klasifikasi(mirip.jalan({ dom_freq_hz: f }), 0).confidence));
  });

  it("lari: std makin besar", () => {
    tidakTurun([3.0, 3.2, 3.5, 4, 5].map((s) => klasifikasi(mirip.lari({ mag_std: s }), 0).confidence));
  });

  it("lari: frek makin besar", () => {
    tidakTurun([2.3, 2.4, 2.6, 2.8, 3.5].map((f) => klasifikasi(mirip.lari({ dom_freq_hz: f }), 0).confidence));
  });

  it("lompat: min_g makin kecil dan peak_g makin besar", () => {
    tidakTurun([0.39, 0.3, 0.2, 0.1, 0].map((m) => klasifikasi(fitur({ min_g: m, peak_g: 5 }), 0).confidence));
    tidakTurun([2.0, 2.2, 2.5, 3, 4].map((p) => klasifikasi(fitur({ min_g: 0, peak_g: p }), 0).confidence));
  });

  it("tidak_diketahui: makin jauh dari jalan (frek naik dari 2,35), confidence tidak turun", () => {
    tidakTurun([2.35, 2.45, 2.6, 2.8].map((f) => klasifikasi(mirip.jalan({ dom_freq_hz: f, mag_std: 2.0 }), 0).confidence));
  });
});

describe("klasifikasi: urutan cek", () => {
  it("lompat menang atas diam", () => {
    expect(klasifikasi(fitur({ mag_std: 0.1 }), 1).aktivitas).toBe("lompat");
    expect(klasifikasi(fitur({ mag_std: 0.1, min_g: 0.05, peak_g: 3 }), 0).aktivitas).toBe("lompat");
  });

  it("lompat menang atas lari dan jalan", () => {
    expect(klasifikasi(mirip.lari(), 1).aktivitas).toBe("lompat");
    expect(klasifikasi(mirip.jalan(), 1).aktivitas).toBe("lompat");
    expect(klasifikasi(mirip.lari({ min_g: 0.1, peak_g: 3 }), 0).aktivitas).toBe("lompat");
  });

  it("diam menang atas jalan bila std kecil walau frek dan kejelasan seperti jalan", () => {
    expect(klasifikasi(mirip.jalan({ mag_std: 0.5 }), 0).aktivitas).toBe("diam");
  });

  it("lari menang atas jalan pada frek 2,3 dengan std > 3", () => {
    const h = klasifikasi(mirip.lari({ dom_freq_hz: 2.3, mag_std: 3.5 }), 0);
    expect(h.aktivitas).toBe("lari");
    // jalan juga lolos syarat frek (batas atas 2,3 termasuk) dan std
    expect(h.skor.jalan).toBeGreaterThanOrEqual(0);
  });
});

describe("klasifikasi: jalan kedua lompat dan jumlah lompatan", () => {
  it("lompatan 0 tapi min_g 0,1 dan peak_g 2,5 tetap lompat", () => {
    expect(klasifikasi(fitur({ min_g: 0.1, peak_g: 2.5 }), 0).aktivitas).toBe("lompat");
  });

  it("min_g 0,35 dan peak_g 1,65 (seperti lari) bukan lompat", () => {
    const h = klasifikasi(mirip.lari({ min_g: 0.35, peak_g: 1.65 }), 0);
    expect(h.aktivitas).toBe("lari");
    expect(h.skor.lompat).toBeLessThan(0);
  });

  it("hanya melayang tanpa tolakan/pendaratan (peak_g <= 2) bukan lompat", () => {
    expect(klasifikasi(fitur({ min_g: 0.05, peak_g: 2.0 - 0.01 }), 0).aktivitas).not.toBe("lompat");
  });

  it("lompatan >= 1 menghasilkan lompat dengan confidence 1 walau min_g dan peak_g biasa", () => {
    for (const n of [1, 2, 5]) {
      const h = klasifikasi(fitur({ min_g: 0.9, peak_g: 1.2 }), n);
      expect(h.aktivitas).toBe("lompat");
      expect(h.confidence).toBe(1);
    }
  });
});

describe("klasifikasi: syarat irama dan celah yang disadari", () => {
  it("fitur seperti jalan tapi kejelasan 0,3 menjadi tidak_diketahui", () => {
    expect(klasifikasi(mirip.jalan({ dom_kejelasan: 0.3 }), 0).aktivitas).toBe("tidak_diketahui");
  });

  it("fitur seperti lari tapi kejelasan 0,3 menjadi tidak_diketahui", () => {
    expect(klasifikasi(mirip.lari({ dom_kejelasan: 0.3 }), 0).aktivitas).toBe("tidak_diketahui");
  });

  it("dom_freq_hz 0 (sampel < 8) tidak pernah jalan atau lari, walau std dan kejelasan tinggi", () => {
    for (const mag_std of [0.9, 1.8, 3.5, 6]) {
      for (const dom_kejelasan of [0.5, 0.95, 1]) {
        const a = klasifikasi(fitur({ mag_std, dom_freq_hz: 0, dom_kejelasan }), 0).aktivitas;
        expect(["jalan", "lari"], `std ${mag_std} kejelasan ${dom_kejelasan}`).not.toContain(a);
      }
    }
  });

  it("celah: frek 2,6, std 2,0, kejelasan 0,95 -> tidak_diketahui (terlalu cepat untuk jalan, terlalu lemah untuk lari)", () => {
    expect(klasifikasi(fitur({ dom_freq_hz: 2.6, mag_std: 2.0, dom_kejelasan: 0.95 }), 0).aktivitas).toBe("tidak_diketahui");
  });

  it("celah: frek 1,0, std 1,5 -> tidak_diketahui (terlalu lambat untuk jalan)", () => {
    const h = klasifikasi(fitur({ dom_freq_hz: 1.0, mag_std: 1.5, dom_kejelasan: 0.9 }), 0);
    expect(h.aktivitas).toBe("tidak_diketahui");
    expect(h.confidence).toBeCloseTo(0.7, 10);
  });
});

describe("klasifikasi: validasi input", () => {
  const kunci = ["mag_std", "dom_freq_hz", "dom_kejelasan", "min_g", "peak_g"] as const;

  for (const k of kunci) {
    for (const buruk of [NaN, Infinity, -Infinity]) {
      it(`${k} = ${buruk} melempar RangeError`, () => {
        expect(() => klasifikasi(fitur({ [k]: buruk }), 0)).toThrow(RangeError);
      });
    }
  }

  it.each([-1, 1.5, NaN, Infinity])("lompatan %s melempar RangeError", (n) => {
    expect(() => klasifikasi(fitur(), n)).toThrow(RangeError);
  });

  it.each([0, 3])("lompatan %s diterima", (n) => {
    expect(() => klasifikasi(fitur(), n)).not.toThrow();
  });
});

describe("klasifikasi: cocok dengan skema", () => {
  const sinyal: Array<[string, OpsiSinyal]> = [
    ["diam", { aktivitas: "diam", durasi_ms: 10_000 }],
    ["jalan", { aktivitas: "jalan", durasi_ms: 10_000 }],
    ["lari", { aktivitas: "lari", durasi_ms: 10_000 }],
    ["lompat", { aktivitas: "lompat", durasi_ms: 10_000 }],
    ["kocok", { aktivitas: "kocok", durasi_ms: 10_000 }],
  ];

  it.each(sinyal)("%s: aktivitas anggota AKTIVITAS dan telemetri lolos skemaTelemetri", (_nama, opsi) => {
    for (const benih of [1, 2, 3, 4, 5]) {
      for (const [i, h] of dariOpsi({ ...opsi, benih }).entries()) {
        expect(AKTIVITAS as readonly string[], `benih ${benih} jendela ${i}`).toContain(h.aktivitas);
        const f = h.fitur;
        const bulat = (v: number) => Math.round(v * 100) / 100;
        const pesan = {
          v: 1,
          seq: i,
          ts: 1_764_480_000_000,
          window_ms: 2000,
          n: f.n,
          activity: h.aktivitas,
          confidence: bulat(h.confidence),
          steps: 0,
          jumps: h.lompatan,
          mag_mean: bulat(f.mag_mean),
          mag_std: bulat(f.mag_std),
          dom_freq_hz: f.dom_freq_hz,
          peak_g: bulat(f.peak_g),
          min_g: bulat(f.min_g),
          battery: 0.5,
          bytes_raw: f.bytes_raw,
        };
        const r = skemaTelemetri.safeParse(pesan);
        expect(r.success, r.success ? "" : JSON.stringify(r.error.issues)).toBe(true);
      }
    }
  });
});

describe("klasifikasi: tidak bergantung orientasi HP", () => {
  const putar: Array<[string, (p: Sampel) => Sampel]> = [
    ["tukar sumbu", (p) => ({ t: p.t, x: p.z, y: p.x, z: p.y })],
    ["rotasi 90 derajat di sumbu z", (p) => ({ t: p.t, x: -p.y, y: p.x, z: p.z })],
    ["balik tanda semua sumbu", (p) => ({ t: p.t, x: -p.x, y: -p.y, z: -p.z })],
  ];

  it.each(["diam", "jalan", "lari", "lompat", "kocok"] as const)("%s: memutar sumbu tidak mengubah aktivitas tiap jendela", (aktivitas) => {
    for (const benih of [1, 2, 3, 4, 5, 6]) {
      const { sampel } = buatSinyal({ aktivitas, durasi_ms: 20_000, benih });
      const asli = klasifikasiSinyal(sampel, 2000).map((h) => h.aktivitas);
      for (const [nama, fn] of putar) {
        const hasil = klasifikasiSinyal(sampel.map(fn), 2000).map((h) => h.aktivitas);
        expect(hasil, `${nama} benih ${benih}`).toEqual(asli);
      }
    }
  });
});
