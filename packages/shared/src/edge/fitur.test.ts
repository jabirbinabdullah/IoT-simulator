import { describe, expect, it } from "vitest";
import { BYTES_PER_SAMPEL_MENTAH, FREK_DOMINAN, G } from "../konstanta.js";
import { skemaTelemetri } from "../skema/telemetri.js";
import { hitungFitur } from "./fitur.js";
import { AKTIVITAS_SINTETIS, buatSinyal, type OpsiSinyal, type Sampel } from "./sinyal.js";

const BENIH = Array.from({ length: 30 }, (_, i) => i + 1);

const grid = (() => {
  const { min_hz, maks_hz, langkah_hz } = FREK_DOMINAN;
  const jumlah = Math.round((maks_hz - min_hz) / langkah_hz) + 1;
  return Array.from({ length: jumlah }, (_, k) => Math.round((min_hz + k * langkah_hz) * 1000) / 1000);
})();

const fiturDari = (opsi: OpsiSinyal) => hitungFitur(buatSinyal(opsi).sampel);

describe("hitungFitur: input dan nilai eksak", () => {
  it("melempar RangeError untuk jendela kosong", () => {
    expect(() => hitungFitur([])).toThrow(RangeError);
  });

  it("diam sempurna (0,0,G): std 0, frekuensi 0, kejelasan 0, peak = min = 1 g", () => {
    const sampel: Sampel[] = Array.from({ length: 100 }, (_, i) => ({ t: i * 20, x: 0, y: 0, z: G }));
    const f = hitungFitur(sampel);
    expect(f.n).toBe(100);
    expect(f.mag_mean).toBeCloseTo(G, 10);
    expect(f.mag_std).toBeCloseTo(0, 10);
    expect(f.peak_g).toBeCloseTo(1, 10);
    expect(f.min_g).toBeCloseTo(1, 10);
    expect(f.dom_freq_hz).toBe(0);
    expect(f.dom_kejelasan).toBe(0);
    expect(f.bytes_raw).toBe(100 * BYTES_PER_SAMPEL_MENTAH);
  });

  it("satu sampel: nilai sama dengan |a|, std 0, frekuensi 0", () => {
    const f = hitungFitur([{ t: 0, x: 3, y: 4, z: 0 }]);
    expect(f.n).toBe(1);
    expect(f.mag_mean).toBeCloseTo(5, 10);
    expect(f.mag_std).toBe(0);
    expect(f.peak_g).toBeCloseTo(5 / G, 10);
    expect(f.min_g).toBeCloseTo(5 / G, 10);
    expect(f.dom_freq_hz).toBe(0);
    expect(f.bytes_raw).toBe(BYTES_PER_SAMPEL_MENTAH);
  });

  it("nilai eksak untuk sampel buatan tangan (|a| = 2, 4, 6, 8)", () => {
    const f = hitungFitur([
      { t: 0, x: 2, y: 0, z: 0 },
      { t: 20, x: 0, y: 4, z: 0 },
      { t: 40, x: 0, y: 0, z: 6 },
      { t: 60, x: 0, y: 0, z: -8 },
    ]);
    expect(f.n).toBe(4);
    expect(f.mag_mean).toBeCloseTo(5, 10);
    expect(f.mag_std).toBeCloseTo(Math.sqrt(5), 10); // ((9+1+1+9)/4)=5
    expect(f.peak_g).toBeCloseTo(8 / G, 10);
    expect(f.min_g).toBeCloseTo(2 / G, 10);
    expect(f.bytes_raw).toBe(4 * BYTES_PER_SAMPEL_MENTAH);
  });

  it("kurang dari 8 sampel memberi dom_freq_hz 0 walau sinyal bervariasi", () => {
    const sampel: Sampel[] = Array.from({ length: 7 }, (_, i) => ({
      t: i * 100,
      x: 0,
      y: 0,
      z: G + 3 * Math.sin(2 * Math.PI * 1.8 * (i * 0.1)),
    }));
    const f = hitungFitur(sampel);
    expect(f.mag_std).toBeGreaterThan(0);
    expect(f.dom_freq_hz).toBe(0);
    expect(f.dom_kejelasan).toBe(0);
  });

  it("8 sampel bervariasi sudah menghasilkan frekuensi di grid", () => {
    const sampel: Sampel[] = Array.from({ length: 8 }, (_, i) => ({
      t: i * 50,
      x: 0,
      y: 0,
      z: G + 3 * Math.sin(2 * Math.PI * 2 * (i * 0.05)),
    }));
    expect(grid).toContain(hitungFitur(sampel).dom_freq_hz);
  });
});

describe("hitungFitur: frekuensi dominan", () => {
  for (const [nama, aktivitas, frek] of [
    ["jalan", "jalan", 1.8],
    ["lari", "lari", 2.8],
  ] as const) {
    it(`${nama} ${frek} Hz tanpa derau menghasilkan ${frek} (benih 1-30)`, () => {
      for (const benih of BENIH) {
        const f = fiturDari({ aktivitas, durasi_ms: 2000, benih, derau: 0 });
        expect(f.dom_freq_hz, `benih ${benih}`).toBe(frek);
      }
    });

    it(`${nama} ${frek} Hz dengan derau bawaan menghasilkan ${frek} (benih 1-30)`, () => {
      for (const benih of BENIH) {
        const f = fiturDari({ aktivitas, durasi_ms: 2000, benih });
        expect(f.dom_freq_hz, `benih ${benih}`).toBe(frek);
      }
    });
  }

  it.each([1.2, 2.0, 2.5, 3.5])("frekuensi %s Hz terdeteksi dalam ±0,1 Hz (tanpa dan dengan derau)", (frek_hz) => {
    for (const benih of BENIH) {
      for (const derau of [0, 0.3]) {
        const f = fiturDari({ aktivitas: "jalan", durasi_ms: 2000, benih, frek_hz, derau });
        expect(Math.abs(f.dom_freq_hz - frek_hz), `benih ${benih} derau ${derau} hasil ${f.dom_freq_hz}`).toBeLessThanOrEqual(0.1 + 1e-9);
      }
    }
  });

  it("hasil selalu di grid FREK_DOMINAN (tanpa galat floating) atau 0", () => {
    for (const aktivitas of AKTIVITAS_SINTETIS) {
      for (const benih of BENIH) {
        const f = fiturDari({ aktivitas, durasi_ms: 2000, benih });
        if (f.dom_freq_hz === 0) continue;
        expect(grid, `${aktivitas} benih ${benih} hasil ${f.dom_freq_hz}`).toContain(f.dom_freq_hz);
        expect(f.dom_freq_hz).toBeGreaterThanOrEqual(0.5);
        expect(f.dom_freq_hz).toBeLessThanOrEqual(5);
      }
    }
  });

  it("nilai grid tidak mengandung galat seperti 0.30000000000000004", () => {
    expect(grid).toContain(0.5);
    expect(grid).toContain(5);
    expect(grid.every((v) => Math.round(v * 10) / 10 === v)).toBe(true);
  });

  it.each([30, 100])("laju sampel tidak seragam (%i Hz, jitter besar) tetap menghasilkan frekuensi benar", (fs) => {
    const jitter = (1000 / fs) * 0.45;
    for (const benih of BENIH) {
      const jalan = fiturDari({ aktivitas: "jalan", durasi_ms: 2000, benih, frek_sampel_hz: fs, jitter_ms: jitter });
      expect(jalan.dom_freq_hz, `jalan benih ${benih}`).toBe(1.8);
      const lari = fiturDari({ aktivitas: "lari", durasi_ms: 2000, benih, frek_sampel_hz: fs, jitter_ms: jitter });
      expect(lari.dom_freq_hz, `lari benih ${benih}`).toBe(2.8);
    }
  });

  it("t0 besar (epoch ms) tidak mengubah hasil", () => {
    const a = fiturDari({ aktivitas: "jalan", durasi_ms: 2000, benih: 4 });
    const b = fiturDari({ aktivitas: "jalan", durasi_ms: 2000, benih: 4, t0: 1_764_480_000_000 });
    expect(b.dom_freq_hz).toBe(a.dom_freq_hz);
    expect(b.dom_kejelasan).toBeCloseTo(a.dom_kejelasan, 6);
  });
});

describe("hitungFitur: dom_kejelasan", () => {
  it("selalu di [0, 1] untuk semua aktivitas dan benih", () => {
    for (const aktivitas of AKTIVITAS_SINTETIS) {
      for (const benih of BENIH) {
        const k = fiturDari({ aktivitas, durasi_ms: 2000, benih }).dom_kejelasan;
        expect(k, `${aktivitas} benih ${benih}`).toBeGreaterThanOrEqual(0);
        expect(k, `${aktivitas} benih ${benih}`).toBeLessThanOrEqual(1);
      }
    }
  });

  it("jalan dan lari teratur: kejelasan > 0,8", () => {
    for (const aktivitas of ["jalan", "lari"] as const) {
      for (const benih of BENIH) {
        const k = fiturDari({ aktivitas, durasi_ms: 2000, benih }).dom_kejelasan;
        expect(k, `${aktivitas} benih ${benih} = ${k}`).toBeGreaterThan(0.8);
      }
    }
  });

  it("kocok tidak teratur: kejelasan < 0,2", () => {
    for (const benih of BENIH) {
      const k = fiturDari({ aktivitas: "kocok", durasi_ms: 2000, benih }).dom_kejelasan;
      expect(k, `kocok benih ${benih} = ${k}`).toBeLessThan(0.2);
    }
  });

  it("diam dengan derau: kejelasan < 0,3", () => {
    for (const benih of BENIH) {
      const k = fiturDari({ aktivitas: "diam", durasi_ms: 2000, benih }).dom_kejelasan;
      expect(k, `diam benih ${benih} = ${k}`).toBeLessThan(0.3);
    }
  });
});

describe("hitungFitur: tidak bergantung orientasi", () => {
  const banding = (a: ReturnType<typeof hitungFitur>, b: ReturnType<typeof hitungFitur>) => {
    expect(b.n).toBe(a.n);
    expect(b.mag_mean).toBeCloseTo(a.mag_mean, 9);
    expect(b.mag_std).toBeCloseTo(a.mag_std, 9);
    expect(b.peak_g).toBeCloseTo(a.peak_g, 9);
    expect(b.min_g).toBeCloseTo(a.min_g, 9);
    expect(b.dom_freq_hz).toBe(a.dom_freq_hz);
    expect(b.dom_kejelasan).toBeCloseTo(a.dom_kejelasan, 9);
    expect(b.bytes_raw).toBe(a.bytes_raw);
  };

  it.each(["diam", "jalan", "lari", "lompat", "kocok"] as const)("memutar sumbu tidak mengubah fitur (%s)", (aktivitas) => {
    const { sampel } = buatSinyal({ aktivitas, durasi_ms: 2000, benih: 9 });
    const asli = hitungFitur(sampel);
    // tukar sumbu
    banding(asli, hitungFitur(sampel.map((p) => ({ t: p.t, x: p.z, y: p.x, z: p.y }))));
    // rotasi 90 derajat di sumbu z
    banding(asli, hitungFitur(sampel.map((p) => ({ t: p.t, x: -p.y, y: p.x, z: p.z }))));
    // balik tanda semua sumbu
    banding(asli, hitungFitur(sampel.map((p) => ({ t: p.t, x: -p.x, y: -p.y, z: -p.z }))));
  });
});

describe("hitungFitur: cocok dengan skemaTelemetri", () => {
  it.each(["diam", "jalan", "lari", "lompat", "kocok"] as const)("fitur dari sinyal %s membentuk telemetri yang valid", (aktivitas) => {
    const f = fiturDari({ aktivitas, durasi_ms: 2000, benih: 11 });
    const bulat = (v: number) => Math.round(v * 100) / 100;
    const pesan = {
      v: 1,
      seq: 1,
      ts: 1_764_480_000_000,
      window_ms: 2000,
      n: f.n,
      activity: aktivitas === "kocok" ? "tidak_diketahui" : aktivitas,
      confidence: 0.8,
      steps: 0,
      jumps: 0,
      mag_mean: bulat(f.mag_mean),
      mag_std: bulat(f.mag_std),
      dom_freq_hz: f.dom_freq_hz,
      peak_g: bulat(f.peak_g),
      min_g: bulat(f.min_g),
      battery: 0.5,
      bytes_raw: f.bytes_raw,
    };
    const hasil = skemaTelemetri.safeParse(pesan);
    expect(hasil.success, hasil.success ? "" : JSON.stringify(hasil.error.issues)).toBe(true);
  });

  it("kelima nilai activity yang sah lolos dengan fitur yang sama", () => {
    const f = fiturDari({ aktivitas: "jalan", durasi_ms: 2000, benih: 1 });
    for (const activity of ["diam", "jalan", "lari", "lompat", "tidak_diketahui"]) {
      const pesan = {
        v: 1, seq: 0, ts: 1_764_480_000_000, window_ms: 2000, n: f.n, activity, confidence: 0.5,
        steps: 0, jumps: 0,
        mag_mean: Math.round(f.mag_mean * 100) / 100, mag_std: Math.round(f.mag_std * 100) / 100,
        dom_freq_hz: f.dom_freq_hz, peak_g: Math.round(f.peak_g * 100) / 100,
        min_g: Math.round(f.min_g * 100) / 100, battery: 1, bytes_raw: f.bytes_raw,
      };
      expect(skemaTelemetri.safeParse(pesan).success, activity).toBe(true);
    }
  });
});
