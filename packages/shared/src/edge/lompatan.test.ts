import { describe, expect, it } from "vitest";
import { G } from "../konstanta.js";
import { DetektorLompatan } from "./lompatan.js";
import { PengumpulJendela } from "./jendela.js";
import { acakBerbenih, buatSinyal, type Sampel } from "./sinyal.js";

const BENIH = Array.from({ length: 30 }, (_, i) => i + 1);

const hitung = (sampel: readonly Sampel[]) => new DetektorLompatan().proses(sampel);

function jendelaDari(sampel: readonly Sampel[], windowMs: number): Sampel[][] {
  const p = new PengumpulJendela(windowMs);
  const hasil: Sampel[][] = [];
  for (const s of sampel) {
    const j = p.tambah(s);
    if (j) hasil.push(j.sampel);
  }
  return hasil;
}

/**
 * Sampel buatan tangan tiap 10 ms pada sumbu z. `rencana` berisi (mulai_ms, g) berurutan:
 * nilai g berlaku sampai rencana berikutnya. Sebelum rencana pertama: 1 g.
 */
function dariRencana(rencana: Array<[number, number]>, selesaiMs: number, langkahMs = 10): Sampel[] {
  const hasil: Sampel[] = [];
  for (let t = 0; t <= selesaiMs; t += langkahMs) {
    let g = 1;
    for (const [mulai, nilai] of rencana) if (t >= mulai) g = nilai;
    hasil.push({ t, x: 0, y: 0, z: g * G });
  }
  return hasil;
}

describe("DetektorLompatan: akurasi pada sinyal sintetis", () => {
  it("lompat 10 detik (benih 1-30): jumlah sama persis dengan kebenaran", () => {
    for (const benih of BENIH) {
      const { sampel, kebenaran } = buatSinyal({ aktivitas: "lompat", durasi_ms: 10_000, benih });
      expect(hitung(sampel), `benih ${benih}`).toBe(kebenaran.lompatan);
    }
  });

  it("lompat pada laju sampel 30 dan 100 Hz: jumlah sama persis", () => {
    for (const fs of [30, 100]) {
      for (const benih of BENIH) {
        const { sampel, kebenaran } = buatSinyal({
          aktivitas: "lompat",
          durasi_ms: 10_000,
          benih,
          frek_sampel_hz: fs,
          jitter_ms: 0.45 * (1000 / fs),
        });
        expect(hitung(sampel), `${fs} Hz benih ${benih}`).toBe(kebenaran.lompatan);
      }
    }
  });

  it("lompat dengan periode 800, 1000, 1500, 2500 ms: jumlah sama persis", () => {
    for (const periode_lompat_ms of [800, 1000, 1500, 2500]) {
      for (const benih of BENIH) {
        const { sampel, kebenaran } = buatSinyal({ aktivitas: "lompat", durasi_ms: 12_000, benih, periode_lompat_ms });
        expect(hitung(sampel), `periode ${periode_lompat_ms} benih ${benih}`).toBe(kebenaran.lompatan);
      }
    }
  });

  it("lompat dengan waktu epoch besar: jumlah sama persis", () => {
    for (const benih of BENIH) {
      const { sampel, kebenaran } = buatSinyal({ aktivitas: "lompat", durasi_ms: 10_000, benih, t0: 1_764_480_000_000 });
      expect(hitung(sampel), `benih ${benih}`).toBe(kebenaran.lompatan);
    }
  });
});

describe("DetektorLompatan: tidak ada alarm palsu", () => {
  for (const aktivitas of ["diam", "jalan", "lari", "kocok"] as const) {
    it(`${aktivitas}: 0 lompatan untuk benih 1-30`, () => {
      for (const benih of BENIH) {
        const { sampel } = buatSinyal({ aktivitas, durasi_ms: 10_000, benih });
        expect(hitung(sampel), `benih ${benih}`).toBe(0);
      }
    });
  }

  it("lari pada laju sampel 30 dan 100 Hz: 0 lompatan", () => {
    for (const fs of [30, 100]) {
      for (const benih of BENIH) {
        const { sampel } = buatSinyal({ aktivitas: "lari", durasi_ms: 10_000, benih, frek_sampel_hz: fs, jitter_ms: 0.45 * (1000 / fs) });
        expect(hitung(sampel), `${fs} Hz benih ${benih}`).toBe(0);
      }
    }
  });

  it("lari dengan amplitudo besar (7 m/s2, tanpa jatuh bebas penuh) tetap 0 lompatan", () => {
    for (const benih of BENIH) {
      const { sampel } = buatSinyal({ aktivitas: "lari", durasi_ms: 10_000, benih, amplitudo: 7 });
      expect(hitung(sampel), `benih ${benih}`).toBe(0);
    }
  });
});

describe("DetektorLompatan: batas jendela", () => {
  for (const windowMs of [500, 2000, 5000]) {
    it(`lompat: jumlah per jendela ${windowMs} ms dijumlahkan = memproses sekaligus`, () => {
      for (const benih of BENIH) {
        const { sampel } = buatSinyal({ aktivitas: "lompat", durasi_ms: 20_000, benih });
        const jendela = jendelaDari(sampel, windowMs);
        expect(jendela.length).toBeGreaterThan(0);
        const sekaligus = hitung(jendela.flat());
        const d = new DetektorLompatan();
        const total = jendela.reduce((acc, j) => acc + d.proses(j), 0);
        expect(total, `benih ${benih}`).toBe(sekaligus);
      }
    });
  }

  it("lompat: potongan acak (berbenih) dan 1 sampel per panggilan memberi total sama", () => {
    for (const benih of BENIH) {
      const { sampel } = buatSinyal({ aktivitas: "lompat", durasi_ms: 20_000, benih });
      const sekaligus = hitung(sampel);

      const acak = acakBerbenih(benih * 13);
      const d = new DetektorLompatan();
      let total = 0;
      for (let i = 0; i < sampel.length; ) {
        const ukuran = 1 + Math.floor(acak() * 120);
        total += d.proses(sampel.slice(i, i + ukuran));
        i += ukuran;
      }
      expect(total, `potongan acak benih ${benih}`).toBe(sekaligus);

      const satu = new DetektorLompatan();
      let totalSatu = 0;
      for (const s of sampel) totalSatu += satu.proses([s]);
      expect(totalSatu, `satu sampel benih ${benih}`).toBe(sekaligus);
    }
  });
});

describe("DetektorLompatan: invarian orientasi HP", () => {
  const ubah = (sampel: Sampel[], f: (x: number, y: number, z: number) => [number, number, number]): Sampel[] =>
    sampel.map((s) => {
      const [x, y, z] = f(s.x, s.y, s.z);
      return { t: s.t, x, y, z };
    });

  it("tukar sumbu, rotasi, dan balik tanda memberi hasil sama", () => {
    const a = (63 * Math.PI) / 180;
    const rotasi = (x: number, y: number, z: number): [number, number, number] => [
      x * Math.cos(a) - z * Math.sin(a),
      y,
      x * Math.sin(a) + z * Math.cos(a),
    ];
    for (const benih of BENIH) {
      const { sampel } = buatSinyal({ aktivitas: "lompat", durasi_ms: 10_000, benih });
      const asli = hitung(sampel);
      expect(hitung(ubah(sampel, (x, y, z) => [z, x, y])), `tukar benih ${benih}`).toBe(asli);
      expect(hitung(ubah(sampel, rotasi)), `rotasi benih ${benih}`).toBe(asli);
      expect(hitung(ubah(sampel, (x, y, z) => [-x, -y, -z])), `balik tanda benih ${benih}`).toBe(asli);
    }
  });
});

describe("DetektorLompatan: batas skema telemetri per jendela", () => {
  for (const aktivitas of ["diam", "jalan", "lari", "lompat", "kocok"] as const) {
    for (const windowMs of [2000, 5000]) {
      it(`${aktivitas}: lompatan per jendela ${windowMs} ms tidak lebih dari 20`, () => {
        for (const benih of BENIH) {
          const { sampel } = buatSinyal({ aktivitas, durasi_ms: 30_000, benih });
          const d = new DetektorLompatan();
          for (const j of jendelaDari(sampel, windowMs)) {
            expect(d.proses(j), `benih ${benih}`).toBeLessThanOrEqual(20);
          }
        }
      });
    }
  }
});

describe("DetektorLompatan: reset", () => {
  it("setelah reset, hasil sama dengan detektor baru", () => {
    for (const benih of [1, 2, 3, 4, 5]) {
      const a = buatSinyal({ aktivitas: "lompat", durasi_ms: 10_000, benih }).sampel;
      const b = buatSinyal({ aktivitas: "lompat", durasi_ms: 10_000, benih: benih + 100, t0: 50 }).sampel;
      const d = new DetektorLompatan();
      d.proses(a);
      d.reset();
      expect(d.proses(b), `benih ${benih}`).toBe(hitung(b));
    }
  });

  it("reset di tengah fase melayang membuang keadaan lama", () => {
    // melayang 150 ms lalu 3 g; kalau keadaan 'melayang' tersisa, awal sampel baru bisa terhitung salah
    const sebelum = dariRencana([[100, 0.05]], 400); // berakhir saat masih melayang
    const d = new DetektorLompatan();
    d.proses(sebelum);
    d.reset();
    const sesudah = dariRencana([[0, 3]], 100); // langsung 3 g tanpa melayang
    expect(d.proses(sesudah)).toBe(0);
  });

  it("reset di tengah menunggu pendaratan membuang keadaan lama", () => {
    const sebelum = dariRencana([[100, 0.05], [250, 1]], 300); // melayang usai, menunggu mendarat
    const d = new DetektorLompatan();
    d.proses(sebelum);
    d.reset();
    expect(d.proses(dariRencana([[0, 3]], 100))).toBe(0);
  });
});

describe("DetektorLompatan: kasus tepi buatan tangan", () => {
  it("array kosong menghasilkan 0 lompatan", () => {
    expect(hitung([])).toBe(0);
  });

  it("satu sampel menghasilkan 0 lompatan", () => {
    expect(hitung([{ t: 0, x: 0, y: 0, z: 3 * G }])).toBe(0);
    expect(hitung([{ t: 0, x: 0, y: 0, z: 0 }])).toBe(0);
  });

  it("melayang hanya 80 ms lalu 3 g: 0 lompatan", () => {
    // melayang t=500..570, sampel normal pertama di 580 -> 80 ms; 3 g di 590
    const s = dariRencana([[500, 0.05], [580, 1], [590, 3], [600, 1]], 1000);
    expect(hitung(s)).toBe(0);
  });

  it("melayang 150 ms lalu 3 g dalam 300 ms: 1 lompatan", () => {
    // melayang 500..640, berakhir di 650; 3 g di 950 (300 ms setelah melayang berakhir)
    const s = dariRencana([[500, 0.05], [650, 1], [950, 3], [960, 1]], 1500);
    expect(hitung(s)).toBe(1);
  });

  it("melayang 150 ms lalu 3 g setelah 500 ms: 0 lompatan", () => {
    const s = dariRencana([[500, 0.05], [650, 1], [1150, 3], [1160, 1]], 1700);
    expect(hitung(s)).toBe(0);
  });

  it("puncak pendaratan tepat di sampel pertama setelah melayang tetap dihitung 1", () => {
    const s = dariRencana([[500, 0.05], [650, 3], [660, 1]], 1000);
    expect(hitung(s)).toBe(1);
  });

  it("puncak 1,9 g (di bawah ambang 2 g) setelah melayang: 0 lompatan", () => {
    const s = dariRencana([[500, 0.05], [650, 1], [700, 1.9], [710, 1]], 1200);
    expect(hitung(s)).toBe(0);
  });

  it("satu lompatan tidak dihitung dua kali walau 3 g bertahan lama", () => {
    const s = dariRencana([[500, 0.05], [650, 1], [700, 3.5], [900, 1]], 1500);
    expect(hitung(s)).toBe(1);
  });

  it("dua lompatan berurutan dihitung 2", () => {
    const s = dariRencana(
      [[500, 0.05], [650, 1], [700, 3], [720, 1], [1500, 0.05], [1650, 1], [1700, 3], [1720, 1]],
      2500,
    );
    expect(hitung(s)).toBe(2);
  });

  it("jatuh bebas yang terpotong di tengah antara dua panggilan proses() tetap dihitung 1", () => {
    const s = dariRencana([[500, 0.05], [650, 1], [700, 3], [720, 1]], 1200);
    for (let potong = 1; potong < s.length; potong++) {
      const d = new DetektorLompatan();
      const total = d.proses(s.slice(0, potong)) + d.proses(s.slice(potong));
      expect(total, `dipotong di indeks ${potong} (t=${s[potong]!.t})`).toBe(1);
    }
  });
});
