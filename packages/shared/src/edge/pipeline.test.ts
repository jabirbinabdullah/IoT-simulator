import { describe, expect, it } from "vitest";
import { skemaTelemetri } from "../skema/telemetri.js";
import { hitungFitur } from "./fitur.js";
import { PengumpulJendela } from "./jendela.js";
import { klasifikasi } from "./klasifikasi.js";
import { DetektorLompatan } from "./lompatan.js";
import { PipelineEdge, type HasilJendela, type OpsiPipeline } from "./pipeline.js";
import { buatSinyal, type AktivitasSintetis, type Sampel } from "./sinyal.js";

/** Waktu awal tetap (ms epoch), supaya tes tidak memakai jam nyata. */
const T0 = 1764480000000;
const BENIH = [1, 2, 3, 4, 5];
/** 10050 ms → tepat 5 jendela 2 dtk selesai (sampel di atas 10000 ms menutup jendela ke-5). */
const DURASI = 10050;

/** Masukkan semua sampel ke pipeline, kumpulkan hasil jendela yang selesai. */
function jalankan(sampel: readonly Sampel[], opsi?: OpsiPipeline, pipa = new PipelineEdge(opsi)): HasilJendela[] {
  const hasil: HasilJendela[] = [];
  for (const s of sampel) {
    const h = pipa.tambah(s);
    if (h) hasil.push(h);
  }
  return hasil;
}

const sinyal = (aktivitas: AktivitasSintetis, benih: number, durasi_ms = DURASI, t0 = T0) =>
  buatSinyal({ aktivitas, benih, durasi_ms, t0 });

const jumlah = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

/** Sampel konstan dengan |a| = mag (m/s²) setiap `langkahMs`, dari t sampai t+durasi. */
function sampelKonstan(mag: number, t0: number, durasi: number, langkahMs: number): Sampel[] {
  const out: Sampel[] = [];
  for (let t = t0; t < t0 + durasi; t += langkahMs) out.push({ t, x: mag, y: 0, z: 0 });
  return out;
}

/** Banyak angka di belakang koma kurang dari atau sama dengan d. */
const bulatKe = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d === v;

describe("PipelineEdge: pesan lolos skema untuk tiap aktivitas", () => {
  const harapan: [AktivitasSintetis, string][] = [
    ["diam", "diam"],
    ["jalan", "jalan"],
    ["lari", "lari"],
    ["lompat", "lompat"],
    ["kocok", "tidak_diketahui"],
  ];

  for (const [asal, aktivitas] of harapan) {
    it(`sinyal ${asal} menghasilkan telemetri valid dengan aktivitas ${aktivitas}`, () => {
      for (const benih of BENIH) {
        const hasil = jalankan(sinyal(asal, benih).sampel);
        expect(hasil).toHaveLength(5);
        for (const h of hasil) {
          const r = skemaTelemetri.safeParse(h.telemetri);
          expect(r.success, `benih ${benih}: ${JSON.stringify(r.error?.issues)}`).toBe(true);
          expect(h.telemetri.activity, `benih ${benih}`).toBe(aktivitas);
        }
      }
    });

    it(`pesan telemetri ${asal} kurang dari 1024 byte dan sekitar 250 byte`, () => {
      const hasil = jalankan(sinyal(asal, 1).sampel);
      for (const h of hasil) {
        const ukuran = JSON.stringify(h.telemetri).length;
        expect(ukuran).toBeLessThan(1024);
        expect(ukuran).toBeGreaterThan(150);
        expect(ukuran).toBeLessThan(350);
      }
    });
  }
});

describe("PipelineEdge: aturan steps", () => {
  for (const asal of ["jalan", "lari"] as const) {
    it(`jumlah steps seluruh pesan ${asal} sama dengan jumlah langkah sebenarnya`, () => {
      for (const benih of BENIH) {
        const s = sinyal(asal, benih);
        const hasil = jalankan(s.sampel);
        expect(jumlah(hasil.map((h) => h.telemetri.steps)), `benih ${benih}`).toBe(s.kebenaran.langkah);
      }
    });
  }

  it("steps selalu 0 pada sinyal lompat walau detektor langkah menemukan langkah palsu", () => {
    let adaLangkahPalsu = false;
    for (const benih of BENIH) {
      const hasil = jalankan(sinyal("lompat", benih).sampel);
      for (const h of hasil) {
        expect(h.telemetri.steps).toBe(0);
        if (h.langkah_terdeteksi > 0) adaLangkahPalsu = true;
      }
    }
    // Bukti bahwa aturan steps = 0 memang berperan (bukan kebetulan).
    expect(adaLangkahPalsu).toBe(true);
  });

  it("steps selalu 0 pada HP dikocok (tidak_diketahui)", () => {
    for (const benih of BENIH) {
      const hasil = jalankan(sinyal("kocok", benih).sampel);
      for (const h of hasil) {
        expect(h.telemetri.activity).toBe("tidak_diketahui");
        expect(h.telemetri.steps).toBe(0);
      }
    }
  });

  it("jumlah jumps seluruh pesan lompat sama dengan jumlah lompatan sebenarnya", () => {
    for (const benih of BENIH) {
      const s = sinyal("lompat", benih);
      const hasil = jalankan(s.sampel);
      expect(jumlah(hasil.map((h) => h.telemetri.jumps)), `benih ${benih}`).toBe(s.kebenaran.lompatan);
    }
  });

  it("sinyal diam tidak menghasilkan langkah maupun lompatan", () => {
    const hasil = jalankan(sinyal("diam", 1).sampel);
    for (const h of hasil) {
      expect(h.telemetri.steps).toBe(0);
      expect(h.telemetri.jumps).toBe(0);
    }
  });
});

describe("PipelineEdge: seq, ts, window_ms, deterministik", () => {
  it("seq berurutan 0,1,2,... tanpa celah", () => {
    const hasil = jalankan(sinyal("jalan", 1).sampel);
    expect(hasil.map((h) => h.telemetri.seq)).toEqual([0, 1, 2, 3, 4]);
  });

  it("ts sama dengan akhir jendela (t0 + k * window_ms) pada sinyal rapat tanpa jitter", () => {
    const { sampel } = buatSinyal({ aktivitas: "diam", durasi_ms: DURASI, t0: T0, benih: 1, jitter_ms: 0 });
    const hasil = jalankan(sampel);
    expect(hasil.map((h) => h.telemetri.ts)).toEqual([1, 2, 3, 4, 5].map((k) => T0 + k * 2000));
  });

  it("window_ms mengikuti opsi dan memengaruhi jumlah pesan", () => {
    const { sampel } = buatSinyal({ aktivitas: "diam", durasi_ms: 6050, t0: T0, benih: 1, jitter_ms: 0 });
    const hasil = jalankan(sampel, { window_ms: 3000 });
    expect(hasil).toHaveLength(2);
    for (const h of hasil) expect(h.telemetri.window_ms).toBe(3000);
    expect(hasil.map((h) => h.telemetri.ts)).toEqual([T0 + 3000, T0 + 6000]);
  });

  it("window_ms bawaan 2000", () => {
    const hasil = jalankan(sinyal("diam", 1).sampel);
    for (const h of hasil) expect(h.telemetri.window_ms).toBe(2000);
  });

  it("window_ms di luar batas ditolak saat membuat pipeline", () => {
    expect(() => new PipelineEdge({ window_ms: 100 })).toThrow(RangeError);
  });

  it("dua pipeline dengan input sama menghasilkan keluaran persis sama", () => {
    const s = sinyal("lari", 7).sampel;
    const a = jalankan(s);
    const b = jalankan(s);
    expect(a).toEqual(b);
  });

  it("ts bernilai bilangan bulat", () => {
    const hasil = jalankan(sinyal("jalan", 3).sampel);
    for (const h of hasil) expect(Number.isInteger(h.telemetri.ts)).toBe(true);
  });
});

describe("PipelineEdge: pergantian aktivitas", () => {
  it("jalan lalu lompat lalu diam: aktivitas berganti dan aturan steps tetap berlaku", () => {
    const a = sinyal("jalan", 1, 10050, T0);
    const b = sinyal("lompat", 2, 10050, T0 + 10050);
    const c = sinyal("diam", 3, 10050, T0 + 20100);
    const hasil = jalankan([...a.sampel, ...b.sampel, ...c.sampel]);
    expect(hasil.length).toBeGreaterThanOrEqual(14);

    const urutan = hasil.map((h) => h.telemetri.activity);
    // Abaikan jendela perbatasan (campuran dua sinyal): lihat bagian dalam tiap segmen.
    expect(urutan.slice(0, 4).every((x) => x === "jalan")).toBe(true);
    expect(urutan.slice(5, 9).every((x) => x === "lompat")).toBe(true);
    expect(urutan.slice(10, 14).every((x) => x === "diam")).toBe(true);

    for (const h of hasil) {
      if (h.telemetri.activity === "lompat" || h.telemetri.activity === "tidak_diketahui") {
        expect(h.telemetri.steps).toBe(0);
      }
      expect(skemaTelemetri.safeParse(h.telemetri).success).toBe(true);
    }
    // seq tetap berurutan di seluruh perjalanan
    expect(hasil.map((h) => h.telemetri.seq)).toEqual(hasil.map((_, i) => i));
  });
});

describe("PipelineEdge: reset", () => {
  it("seq tetap berlanjut setelah reset", () => {
    const pipa = new PipelineEdge();
    const a = jalankan(sinyal("diam", 1, 4050).sampel, undefined, pipa);
    expect(a.map((h) => h.telemetri.seq)).toEqual([0, 1]);
    pipa.reset();
    const b = jalankan(sinyal("diam", 2, 4050, T0 + 100000).sampel, undefined, pipa);
    expect(b.map((h) => h.telemetri.seq)).toEqual([2, 3]);
  });

  it("jendela setengah jadi dibuang saat reset", () => {
    const pipa = new PipelineEdge();
    // 2500 ms: satu jendela selesai, sisa ±500 ms menggantung
    const a = jalankan(buatSinyal({ aktivitas: "diam", durasi_ms: 2500, t0: T0, benih: 1, jitter_ms: 0 }).sampel, undefined, pipa);
    expect(a).toHaveLength(1);
    pipa.reset();
    const t1 = T0 + 50000;
    const b = jalankan(buatSinyal({ aktivitas: "diam", durasi_ms: 2050, t0: t1, benih: 2, jitter_ms: 0 }).sampel, undefined, pipa);
    expect(b).toHaveLength(1);
    // Jendela baru mulai dari sampel pertama setelah reset, bukan dari sisa lama.
    expect(b[0]!.telemetri.ts).toBe(t1 + 2000);
    expect(b[0]!.telemetri.n).toBe(100); // 2000 ms × 50 Hz, tanpa sampel sisa
  });

  it("reset menerima waktu mundur (sampel lama tidak dihitung dibuang)", () => {
    const pipa = new PipelineEdge();
    jalankan(sinyal("diam", 1, 3000, T0 + 100000).sampel, undefined, pipa);
    pipa.reset();
    jalankan(sinyal("diam", 1, 3000, T0).sampel, undefined, pipa);
    expect(pipa.dibuang).toBe(0);
  });
});

describe("PipelineEdge: bacaBaterai", () => {
  const satuPesan = (bacaBaterai?: () => number | null) => {
    const opsi: OpsiPipeline = bacaBaterai ? { bacaBaterai } : {};
    const h = jalankan(sinyal("diam", 1, 2050).sampel, opsi);
    expect(h).toHaveLength(1);
    expect(skemaTelemetri.safeParse(h[0]!.telemetri).success).toBe(true);
    return h[0]!.telemetri.battery;
  };

  it("tanpa opsi bacaBaterai: battery null", () => {
    expect(satuPesan()).toBeNull();
  });

  // Diubah di review 2.9 (C13, disetujui lead): 1 desimal demi privasi (bukan sidik jari HP).
  it("nilai dibulatkan ke 1 desimal", () => {
    expect(satuPesan(() => 0.456)).toBe(0.5);
    expect(satuPesan(() => 0.71)).toBe(0.7);
    expect(satuPesan(() => 0.04)).toBe(0);
    expect(satuPesan(() => 0.96)).toBe(1);
  });

  it("dua level baterai yang berdekatan tidak bisa dibedakan (review 2.9, C13)", () => {
    expect(satuPesan(() => 0.731)).toBe(satuPesan(() => 0.689));
  });

  it("nilai di atas 1 dipotong ke 1, di bawah 0 dipotong ke 0", () => {
    expect(satuPesan(() => 1.7)).toBe(1);
    expect(satuPesan(() => -0.3)).toBe(0);
  });

  it("nilai batas 0 dan 1 tetap apa adanya", () => {
    expect(satuPesan(() => 0)).toBe(0);
    expect(satuPesan(() => 1)).toBe(1);
  });

  it("NaN, Infinity, undefined, dan bukan angka menjadi null", () => {
    expect(satuPesan(() => NaN)).toBeNull();
    expect(satuPesan(() => Infinity)).toBeNull();
    expect(satuPesan((() => undefined) as unknown as () => number | null)).toBeNull();
    expect(satuPesan((() => "0.5") as unknown as () => number | null)).toBeNull();
  });

  it("pembaca baterai yang melempar error menjadi null dan pesan tetap terkirim", () => {
    expect(
      satuPesan(() => {
        throw new Error("tidak didukung");
      }),
    ).toBeNull();
  });

  it("pembaca baterai dipanggil pada tiap jendela, nilainya ikut berubah", () => {
    let nilai = 0.9;
    const hasil = jalankan(sinyal("diam", 1).sampel, { bacaBaterai: () => (nilai -= 0.1) });
    expect(hasil.map((h) => h.telemetri.battery)).toEqual([0.8, 0.7, 0.6, 0.5, 0.4]);
  });
});

describe("PipelineEdge: sampel rusak dan mundur waktu", () => {
  it("sampel NaN dan Infinity dihitung di dibuang dan tidak merusak pesan", () => {
    const pipa = new PipelineEdge();
    const s = sinyal("diam", 1, 4050).sampel;
    const rusak: Sampel[] = [
      { t: s[3]!.t + 0.1, x: NaN, y: 0, z: 0 },
      { t: s[3]!.t + 0.2, x: 0, y: Infinity, z: 0 },
      { t: NaN, x: 0, y: 0, z: 0 },
    ];
    const campur = [...s.slice(0, 4), ...rusak, ...s.slice(4)];
    const hasil = jalankan(campur, undefined, pipa);
    expect(pipa.dibuang).toBe(3);
    expect(hasil).toHaveLength(2);
    for (const h of hasil) expect(skemaTelemetri.safeParse(h.telemetri).success).toBe(true);
  });

  it("sampel yang mundur waktu atau berwaktu sama dihitung di dibuang", () => {
    const pipa = new PipelineEdge();
    pipa.tambah({ t: T0 + 100, x: 0, y: 0, z: 9.8 });
    pipa.tambah({ t: T0 + 50, x: 0, y: 0, z: 9.8 }); // mundur
    pipa.tambah({ t: T0 + 100, x: 0, y: 0, z: 9.8 }); // sama
    expect(pipa.dibuang).toBe(2);
  });

  it("dibuang awalnya 0", () => {
    expect(new PipelineEdge().dibuang).toBe(0);
  });

  it("sampel tunggal belum menghasilkan pesan", () => {
    expect(new PipelineEdge().tambah({ t: T0, x: 0, y: 0, z: 9.8 })).toBeNull();
  });

  it("tanpa sampel sama sekali tidak ada pesan", () => {
    expect(jalankan([])).toEqual([]);
  });
});

describe("PipelineEdge: nilai ekstrem dipotong ke batas skema", () => {
  it("|a| sangat besar: peak_g = 20, mag dipotong 200, pesan tetap lolos skema", () => {
    // |a| = 900 m/s² ≈ 92 g: masih di bawah batas fisik per sumbu (1000), di atas batas skema
    const s = sampelKonstan(900, T0, 2050, 20);
    const hasil = jalankan(s);
    expect(hasil).toHaveLength(1);
    const t = hasil[0]!.telemetri;
    expect(skemaTelemetri.safeParse(t).success).toBe(true);
    expect(t.peak_g).toBe(20);
    expect(t.min_g).toBe(20);
    expect(t.mag_mean).toBe(200);
    expect(t.min_g).toBeLessThanOrEqual(t.peak_g);
  });

  it("sumbu di atas batas fisik (3000 m/s²) dibuang, tidak menghasilkan pesan", () => {
    const pipa = new PipelineEdge();
    const s = sampelKonstan(3000, T0, 2050, 20);
    expect(jalankan(s, undefined, pipa)).toHaveLength(0);
    expect(pipa.dibuang).toBe(s.length);
  });

  it("sampel sangat rapat: paling banyak 1000 sampel per jendela, sisanya dibuang (review 2.9, C3)", () => {
    const pipa = new PipelineEdge({ window_ms: 5000 });
    const s = sampelKonstan(9.8, T0, 5100, 1); // 5000 sampel di jendela pertama
    const hasil = jalankan(s, undefined, pipa);
    expect(hasil).toHaveLength(1);
    const t = hasil[0]!.telemetri;
    expect(skemaTelemetri.safeParse(t).success).toBe(true);
    expect(t.n).toBe(1000);
    expect(t.bytes_raw).toBe(1000 * 48);
    expect(pipa.dibuang).toBe(4000);
  });

  it("sinyal sangat bising tetap menghasilkan pesan valid", () => {
    const { sampel } = buatSinyal({ aktivitas: "kocok", durasi_ms: 4050, t0: T0, benih: 9, derau: 500, amplitudo: 900 });
    const hasil = jalankan(sampel);
    expect(hasil).toHaveLength(2);
    for (const h of hasil) expect(skemaTelemetri.safeParse(h.telemetri).success).toBe(true);
  });
});

describe("PipelineEdge: pembulatan", () => {
  it("confidence, mag, peak, min 2 desimal dan dom_freq_hz 1 desimal", () => {
    for (const asal of ["diam", "jalan", "lari", "lompat", "kocok"] as const) {
      for (const h of jalankan(sinyal(asal, 4).sampel)) {
        const t = h.telemetri;
        expect(bulatKe(t.confidence, 2), `${asal} confidence ${t.confidence}`).toBe(true);
        expect(bulatKe(t.mag_mean, 2), `${asal} mag_mean ${t.mag_mean}`).toBe(true);
        expect(bulatKe(t.mag_std, 2), `${asal} mag_std ${t.mag_std}`).toBe(true);
        expect(bulatKe(t.peak_g, 2), `${asal} peak_g ${t.peak_g}`).toBe(true);
        expect(bulatKe(t.min_g, 2), `${asal} min_g ${t.min_g}`).toBe(true);
        expect(bulatKe(t.dom_freq_hz, 1), `${asal} dom_freq_hz ${t.dom_freq_hz}`).toBe(true);
      }
    }
  });

  it("aktivitas sama dengan klasifikasi pada angka presisi (pembulatan tidak mengubah hasil)", () => {
    for (const asal of ["diam", "jalan", "lari", "lompat", "kocok"] as const) {
      for (const benih of BENIH) {
        const s = sinyal(asal, benih).sampel;
        const hasil = jalankan(s);

        // Hitung ulang dengan modul yang sama, tanpa pembulatan.
        const pengumpul = new PengumpulJendela();
        const detektor = new DetektorLompatan();
        const acuan: { aktivitas: string; confidence: number }[] = [];
        for (const x of s) {
          const j = pengumpul.tambah(x);
          if (!j) continue;
          const k = klasifikasi(hitungFitur(j.sampel), detektor.proses(j.sampel));
          acuan.push({ aktivitas: k.aktivitas, confidence: k.confidence });
        }

        expect(hasil).toHaveLength(acuan.length);
        hasil.forEach((h, i) => {
          expect(h.telemetri.activity, `${asal} benih ${benih} jendela ${i}`).toBe(acuan[i]!.aktivitas);
          expect(Math.abs(h.telemetri.confidence - acuan[i]!.confidence)).toBeLessThanOrEqual(0.005 + 1e-9);
        });
      }
    }
  });

  it("min_g tidak pernah lebih besar dari peak_g", () => {
    for (const asal of ["diam", "jalan", "lari", "lompat", "kocok"] as const) {
      for (const benih of BENIH) {
        for (const h of jalankan(sinyal(asal, benih).sampel)) {
          expect(h.telemetri.min_g).toBeLessThanOrEqual(h.telemetri.peak_g);
        }
      }
    }
  });

  it("bytes_raw = n × 48 byte pada jendela biasa", () => {
    for (const h of jalankan(sinyal("jalan", 1).sampel)) {
      expect(h.telemetri.bytes_raw).toBe(h.telemetri.n * 48);
    }
  });
});

describe("PipelineEdge: hasil tambahan untuk tampilan", () => {
  it("skor memuat nilai tiap kelas dan tidak ikut di telemetri", () => {
    const hasil = jalankan(sinyal("jalan", 1).sampel);
    for (const h of hasil) {
      expect(Object.keys(h.skor).length).toBeGreaterThan(0);
      expect(h.telemetri).not.toHaveProperty("skor");
      expect(h.telemetri).not.toHaveProperty("langkah_terdeteksi");
    }
  });
});
