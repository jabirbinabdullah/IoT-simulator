import { describe, expect, it } from "vitest";
import { AMBANG, G } from "../konstanta.js";
import { magnitude } from "../magnitude.js";
import * as paketShared from "../index.js";
import {
  AKTIVITAS_SINTETIS,
  acakBerbenih,
  buatSinyal,
  type AktivitasSintetis,
  type OpsiSinyal,
  type Sampel,
} from "./sinyal.js";

const BENIH = Array.from({ length: 30 }, (_, i) => i + 1);

function statistik(sampel: Sampel[]) {
  const m = sampel.map((s) => magnitude(s.x, s.y, s.z));
  const rata = m.reduce((a, b) => a + b, 0) / m.length;
  const std = Math.sqrt(m.reduce((a, b) => a + (b - rata) ** 2, 0) / m.length);
  return { rata, std, min_g: Math.min(...m) / G, peak_g: Math.max(...m) / G };
}

function statistikAktivitas(aktivitas: AktivitasSintetis, benih: number) {
  return statistik(buatSinyal({ aktivitas, durasi_ms: 2000, benih }).sampel);
}

describe("acakBerbenih", () => {
  it("menghasilkan angka di rentang [0, 1)", () => {
    const acak = acakBerbenih(42);
    for (let i = 0; i < 5000; i++) {
      const v = acak();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it("benih yang sama menghasilkan urutan yang sama persis", () => {
    const a = acakBerbenih(7);
    const b = acakBerbenih(7);
    for (let i = 0; i < 100; i++) expect(a()).toBe(b());
  });

  it("benih berbeda menghasilkan urutan berbeda", () => {
    const a = acakBerbenih(1);
    const b = acakBerbenih(2);
    const urutanA = Array.from({ length: 10 }, () => a());
    const urutanB = Array.from({ length: 10 }, () => b());
    expect(urutanA).not.toEqual(urutanB);
  });
});

describe("buatSinyal: determinisme", () => {
  for (const aktivitas of AKTIVITAS_SINTETIS) {
    it(`benih yang sama menghasilkan sinyal identik (${aktivitas})`, () => {
      const a = buatSinyal({ aktivitas, durasi_ms: 2000, benih: 5 });
      const b = buatSinyal({ aktivitas, durasi_ms: 2000, benih: 5 });
      expect(b).toEqual(a);
    });

    it(`benih berbeda menghasilkan sinyal berbeda (${aktivitas})`, () => {
      const a = buatSinyal({ aktivitas, durasi_ms: 2000, benih: 5 });
      const b = buatSinyal({ aktivitas, durasi_ms: 2000, benih: 6 });
      expect(b.sampel).not.toEqual(a.sampel);
    });
  }

  it("tanpa benih, hasilnya sama dengan benih 1 (bawaan)", () => {
    const a = buatSinyal({ aktivitas: "jalan", durasi_ms: 1000 });
    const b = buatSinyal({ aktivitas: "jalan", durasi_ms: 1000, benih: 1 });
    expect(b).toEqual(a);
  });
});

describe("buatSinyal: bentuk sampel", () => {
  it("jumlah sampel sesuai durasi x frekuensi sampel", () => {
    const { sampel } = buatSinyal({ aktivitas: "diam", durasi_ms: 2000, benih: 1 });
    expect(sampel.length).toBe(100);
    const { sampel: s2 } = buatSinyal({
      aktivitas: "diam",
      durasi_ms: 1000,
      frek_sampel_hz: 100,
      benih: 1,
    });
    expect(s2.length).toBe(100);
  });

  it("waktu naik ketat dan berada di [t0, t0 + durasi)", () => {
    for (const aktivitas of AKTIVITAS_SINTETIS) {
      for (const benih of [1, 2, 3, 4, 5]) {
        const t0 = 1_764_480_000_000;
        const { sampel } = buatSinyal({ aktivitas, durasi_ms: 2000, benih, t0 });
        for (let i = 0; i < sampel.length; i++) {
          expect(sampel[i]!.t).toBeGreaterThanOrEqual(t0);
          expect(sampel[i]!.t).toBeLessThan(t0 + 2000);
          if (i > 0) expect(sampel[i]!.t).toBeGreaterThan(sampel[i - 1]!.t);
        }
      }
    }
  });

  it("selisih antar sampel kira-kira satu periode, dengan simpangan paling besar dua kali jitter", () => {
    const jitter = 2;
    const { sampel } = buatSinyal({ aktivitas: "diam", durasi_ms: 2000, benih: 3, jitter_ms: jitter });
    for (let i = 1; i < sampel.length; i++) {
      const selisih = sampel[i]!.t - sampel[i - 1]!.t;
      expect(Math.abs(selisih - 20)).toBeLessThanOrEqual(2 * jitter + 1e-9);
    }
  });

  it("jitter 0 menghasilkan jarak waktu persis seragam", () => {
    const { sampel } = buatSinyal({ aktivitas: "jalan", durasi_ms: 2000, benih: 3, jitter_ms: 0 });
    for (let i = 0; i < sampel.length; i++) expect(sampel[i]!.t).toBeCloseTo(i * 20, 9);
  });

  it("semua nilai x, y, z terhingga", () => {
    for (const aktivitas of AKTIVITAS_SINTETIS) {
      const { sampel } = buatSinyal({ aktivitas, durasi_ms: 2000, benih: 9 });
      for (const s of sampel) {
        expect(Number.isFinite(s.t)).toBe(true);
        expect(Number.isFinite(s.x)).toBe(true);
        expect(Number.isFinite(s.y)).toBe(true);
        expect(Number.isFinite(s.z)).toBe(true);
      }
    }
  });

  it("durasi sangat pendek tetap menghasilkan minimal satu sampel", () => {
    const { sampel } = buatSinyal({ aktivitas: "diam", durasi_ms: 1, benih: 1 });
    expect(sampel.length).toBe(1);
  });
});

describe("buatSinyal: statistik |a| per aktivitas (benih 1-30, jendela 2000 ms)", () => {
  it("diam: rata-rata |a| sekitar gravitasi dan std di bawah ambang diam", () => {
    for (const benih of BENIH) {
      const s = statistikAktivitas("diam", benih);
      expect(Math.abs(s.rata - G), `benih ${benih}: rata ${s.rata}`).toBeLessThan(0.1);
      expect(s.std, `benih ${benih}: std ${s.std}`).toBeLessThan(AMBANG.diam.std_maks);
    }
  });

  it("jalan: std |a| di atas ambang jalan", () => {
    for (const benih of BENIH) {
      const s = statistikAktivitas("jalan", benih);
      expect(s.std, `benih ${benih}: std ${s.std}`).toBeGreaterThan(AMBANG.jalan.std_min);
    }
  });

  it("lari: std |a| di atas ambang lari dan puncak tidak sampai syarat lompatan", () => {
    for (const benih of BENIH) {
      const s = statistikAktivitas("lari", benih);
      expect(s.std, `benih ${benih}: std ${s.std}`).toBeGreaterThan(AMBANG.lari.std_min);
      expect(s.peak_g, `benih ${benih}: peak ${s.peak_g}`).toBeLessThan(AMBANG.lompat.puncak_g);
    }
  });

  it("lompat: ada fase melayang (< 0,4 g) dan pendaratan (> 2 g)", () => {
    for (const benih of BENIH) {
      const s = statistikAktivitas("lompat", benih);
      expect(s.min_g, `benih ${benih}: min ${s.min_g}`).toBeLessThan(AMBANG.lompat.melayang_g);
      expect(s.peak_g, `benih ${benih}: peak ${s.peak_g}`).toBeGreaterThan(AMBANG.lompat.puncak_g);
    }
  });

  it("kocok: puncak di bawah 2 g sehingga tidak dianggap lompatan", () => {
    for (const benih of BENIH) {
      const s = statistikAktivitas("kocok", benih);
      expect(s.peak_g, `benih ${benih}: peak ${s.peak_g}`).toBeLessThan(AMBANG.lompat.puncak_g);
    }
  });

  it("selain lompat, tidak ada aktivitas yang memenuhi syarat lompatan sekaligus (melayang DAN puncak)", () => {
    for (const aktivitas of ["diam", "jalan", "lari", "kocok"] as const) {
      for (const benih of BENIH) {
        const s = statistikAktivitas(aktivitas, benih);
        const mirip = s.min_g < AMBANG.lompat.melayang_g && s.peak_g > AMBANG.lompat.puncak_g;
        expect(mirip, `${aktivitas} benih ${benih}: min ${s.min_g}, peak ${s.peak_g}`).toBe(false);
      }
    }
  });
});

describe("buatSinyal: tidak bergantung pada orientasi HP", () => {
  it("benih berbeda memberi arah gravitasi rata-rata berbeda, tetapi |a| diam tetap sekitar G", () => {
    const arah = BENIH.map((benih) => {
      const { sampel } = buatSinyal({ aktivitas: "diam", durasi_ms: 2000, benih });
      const n = sampel.length;
      const rx = sampel.reduce((a, s) => a + s.x, 0) / n;
      const ry = sampel.reduce((a, s) => a + s.y, 0) / n;
      const rz = sampel.reduce((a, s) => a + s.z, 0) / n;
      expect(Math.abs(magnitude(rx, ry, rz) - G)).toBeLessThan(0.1);
      return [rx, ry, rz] as const;
    });
    // Tiap pasangan benih bersebelahan punya arah yang tidak sama.
    for (let i = 1; i < arah.length; i++) {
      const [ax, ay, az] = arah[i - 1]!;
      const [bx, by, bz] = arah[i]!;
      expect(magnitude(ax - bx, ay - by, az - bz)).toBeGreaterThan(0.5);
    }
    // Sebaran komponen cukup lebar: bukan selalu sumbu yang sama.
    const xs = arah.map((a) => a[0]);
    const ys = arah.map((a) => a[1]);
    const zs = arah.map((a) => a[2]);
    for (const k of [xs, ys, zs]) expect(Math.max(...k) - Math.min(...k)).toBeGreaterThan(G);
  });
});

describe("buatSinyal: kunci jawaban (kebenaran)", () => {
  it("jalan 1,8 Hz selama 2000 ms menghasilkan 4 langkah", () => {
    const { kebenaran } = buatSinyal({ aktivitas: "jalan", durasi_ms: 2000, benih: 1 });
    expect(kebenaran).toEqual({ langkah: 4, lompatan: 0 });
  });

  it("langkah sesuai rumus puncak (k + 1/4) / f < durasi untuk beberapa durasi dan frekuensi", () => {
    const kasus = [
      { aktivitas: "jalan", frek_hz: 1.8, durasi_ms: 500, langkah: 1 },
      { aktivitas: "jalan", frek_hz: 1.5, durasi_ms: 4000, langkah: 6 },
      { aktivitas: "jalan", frek_hz: 2.0, durasi_ms: 5000, langkah: 10 },
      { aktivitas: "lari", frek_hz: 2.8, durasi_ms: 3000, langkah: 9 },
      { aktivitas: "lari", frek_hz: 3.0, durasi_ms: 1000, langkah: 3 },
    ] as const;
    for (const k of kasus) {
      const { kebenaran } = buatSinyal({
        aktivitas: k.aktivitas,
        frek_hz: k.frek_hz,
        durasi_ms: k.durasi_ms,
        benih: 1,
      });
      expect(kebenaran.langkah, `${k.aktivitas} ${k.frek_hz} Hz ${k.durasi_ms} ms`).toBe(k.langkah);
      expect(kebenaran.lompatan).toBe(0);
    }
  });

  it("lompat periode 1000 ms: 2000 ms -> 2, 1749 ms -> 1, 1750 ms -> 2, 749 ms -> 0", () => {
    const hitung = (durasi_ms: number) =>
      buatSinyal({ aktivitas: "lompat", durasi_ms, periode_lompat_ms: 1000, benih: 1 }).kebenaran;
    expect(hitung(2000)).toEqual({ langkah: 0, lompatan: 2 });
    expect(hitung(1749)).toEqual({ langkah: 0, lompatan: 1 });
    expect(hitung(1750)).toEqual({ langkah: 0, lompatan: 2 });
    expect(hitung(749)).toEqual({ langkah: 0, lompatan: 0 });
  });

  it("aktivitas diam dan kocok: langkah 0 dan lompatan 0", () => {
    for (const aktivitas of ["diam", "kocok"] as const) {
      const { kebenaran } = buatSinyal({ aktivitas, durasi_ms: 2000, benih: 1 });
      expect(kebenaran).toEqual({ langkah: 0, lompatan: 0 });
    }
  });

  it("jalan dan lari: lompatan 0; lompat: langkah 0", () => {
    expect(buatSinyal({ aktivitas: "jalan", durasi_ms: 2000 }).kebenaran.lompatan).toBe(0);
    expect(buatSinyal({ aktivitas: "lari", durasi_ms: 2000 }).kebenaran.lompatan).toBe(0);
    expect(buatSinyal({ aktivitas: "lompat", durasi_ms: 2000 }).kebenaran.langkah).toBe(0);
  });

  it("jumlah puncak sinus di sinyal bersih (tanpa derau dan jitter) cocok dengan kebenaran langkah", () => {
    const kasus = [
      { aktivitas: "jalan", frek_hz: 1.8, durasi_ms: 2000, amplitudo: 2.5 },
      { aktivitas: "jalan", frek_hz: 1.5, durasi_ms: 4000, amplitudo: 2.5 },
      { aktivitas: "lari", frek_hz: 2.8, durasi_ms: 3000, amplitudo: 5 },
      { aktivitas: "jalan", frek_hz: 1.8, durasi_ms: 500, amplitudo: 2.5 },
    ] as const;
    for (const k of kasus) {
      const { sampel, kebenaran } = buatSinyal({ ...k, derau: 0, jitter_ms: 0, benih: 1 });
      const m = sampel.map((s) => magnitude(s.x, s.y, s.z));
      const ambang = G + 0.5 * k.amplitudo;
      // Hitung "gundukan" terpisah yang melewati setengah amplitudo.
      let puncak = 0;
      let diAtas = false;
      for (const v of m) {
        if (v > ambang && !diAtas) puncak++;
        diAtas = v > ambang;
      }
      expect(puncak, `${k.aktivitas} ${k.frek_hz} Hz ${k.durasi_ms} ms`).toBe(kebenaran.langkah);
    }
  });
});

describe("buatSinyal: validasi opsi", () => {
  const dasar: OpsiSinyal = { aktivitas: "jalan", durasi_ms: 2000, benih: 1 };
  const kasusRusak: Array<[string, Partial<OpsiSinyal>]> = [
    ["durasi nol", { durasi_ms: 0 }],
    ["durasi negatif", { durasi_ms: -100 }],
    ["durasi NaN", { durasi_ms: Number.NaN }],
    ["durasi tak terhingga", { durasi_ms: Number.POSITIVE_INFINITY }],
    ["frekuensi sampel di bawah 10 Hz", { frek_sampel_hz: 9 }],
    ["frekuensi sampel di atas 200 Hz", { frek_sampel_hz: 201 }],
    ["jitter sama dengan setengah periode", { jitter_ms: 10 }],
    ["jitter lebih dari setengah periode", { jitter_ms: 15 }],
    ["jitter negatif", { jitter_ms: -1 }],
    ["derau negatif", { derau: -0.1 }],
    ["frekuensi gerak sama dengan batas Nyquist", { frek_hz: 25 }],
    ["frekuensi gerak di atas Nyquist", { frek_hz: 40 }],
    ["amplitudo negatif", { amplitudo: -1 }],
    ["t0 bukan bilangan terhingga", { t0: Number.NaN }],
  ];

  for (const [nama, opsi] of kasusRusak) {
    it(`melempar RangeError: ${nama}`, () => {
      expect(() => buatSinyal({ ...dasar, ...opsi })).toThrow(RangeError);
    });
  }

  it("melempar RangeError: periode lompat kurang dari 800 ms", () => {
    expect(() =>
      buatSinyal({ aktivitas: "lompat", durasi_ms: 2000, periode_lompat_ms: 799 }),
    ).toThrow(RangeError);
  });

  it("periode lompat tepat 800 ms diterima", () => {
    expect(() =>
      buatSinyal({ aktivitas: "lompat", durasi_ms: 2000, periode_lompat_ms: 800 }),
    ).not.toThrow();
  });

  it("melempar RangeError: aktivitas tidak dikenal", () => {
    expect(() =>
      buatSinyal({ aktivitas: "terbang" as unknown as AktivitasSintetis, durasi_ms: 2000 }),
    ).toThrow(RangeError);
  });

  it("batas yang sah diterima: frekuensi sampel 10 dan 200 Hz", () => {
    expect(() => buatSinyal({ ...dasar, frek_sampel_hz: 10, jitter_ms: 0 })).not.toThrow();
    expect(() => buatSinyal({ ...dasar, frek_sampel_hz: 200 })).not.toThrow();
  });
});

describe("ekspor dari paket shared", () => {
  it("buatSinyal, acakBerbenih, dan daftar aktivitas tersedia lewat index.ts", () => {
    expect(paketShared.buatSinyal).toBe(buatSinyal);
    expect(paketShared.acakBerbenih).toBe(acakBerbenih);
    expect(paketShared.AKTIVITAS_SINTETIS).toBe(AKTIVITAS_SINTETIS);
    expect(paketShared.BAWAAN_SINYAL).toBeDefined();
    expect(paketShared.PROFIL_LOMPAT).toBeDefined();
  });
});
