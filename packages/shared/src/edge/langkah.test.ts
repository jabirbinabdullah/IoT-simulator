import { describe, expect, it } from "vitest";
import { G } from "../konstanta.js";
import { DetektorLangkah } from "./langkah.js";
import { PengumpulJendela } from "./jendela.js";
import { acakBerbenih, buatSinyal, type OpsiSinyal, type Sampel } from "./sinyal.js";

const BENIH = Array.from({ length: 30 }, (_, i) => i + 1);
const T0_EPOCH = 1_764_480_000_000;

const hitung = (sampel: readonly Sampel[]) => new DetektorLangkah().proses(sampel);

/** Pecah sampel jadi jendela waktu lewat PengumpulJendela; kembalikan daftar jendela selesai. */
function jendelaDari(sampel: readonly Sampel[], windowMs: number): Sampel[][] {
  const p = new PengumpulJendela(windowMs);
  const hasil: Sampel[][] = [];
  for (const s of sampel) {
    const j = p.tambah(s);
    if (j) hasil.push(j.sampel);
  }
  return hasil;
}

/** Sampel buatan tangan: |a| (m/s²) pada sumbu z, tiap `langkahMs`, dari t=0. */
function dariBesar(besar: number[], langkahMs = 20, t0 = 0): Sampel[] {
  return besar.map((m, i) => ({ t: t0 + i * langkahMs, x: 0, y: 0, z: m }));
}

describe("DetektorLangkah: akurasi pada sinyal sintetis", () => {
  for (const aktivitas of ["jalan", "lari"] as const) {
    it(`${aktivitas} 10 detik (benih 1-30): selisih dengan kebenaran paling banyak 1`, () => {
      for (const benih of BENIH) {
        const { sampel, kebenaran } = buatSinyal({ aktivitas, durasi_ms: 10_000, benih });
        const n = hitung(sampel);
        expect(Math.abs(n - kebenaran.langkah), `${aktivitas} benih ${benih}: hitung ${n}, benar ${kebenaran.langkah}`).toBeLessThanOrEqual(1);
      }
    });

    it(`${aktivitas}: laju sampel 30/50/100 Hz dengan jitter 0,45 x periode tetap akurat`, () => {
      for (const fs of [30, 50, 100]) {
        for (const benih of BENIH) {
          const { sampel, kebenaran } = buatSinyal({
            aktivitas,
            durasi_ms: 10_000,
            benih,
            frek_sampel_hz: fs,
            jitter_ms: 0.45 * (1000 / fs),
          });
          const n = hitung(sampel);
          expect(Math.abs(n - kebenaran.langkah), `${aktivitas} ${fs} Hz benih ${benih}: hitung ${n}, benar ${kebenaran.langkah}`).toBeLessThanOrEqual(1);
        }
      }
    });

    it(`${aktivitas}: waktu epoch besar (t0 = 1_764_480_000_000) memberi hasil sama dengan t0 = 0`, () => {
      for (const benih of BENIH) {
        const a = buatSinyal({ aktivitas, durasi_ms: 10_000, benih, t0: T0_EPOCH });
        const n = hitung(a.sampel);
        expect(Math.abs(n - a.kebenaran.langkah), `benih ${benih}`).toBeLessThanOrEqual(1);
      }
    });
  }

  it("jalan dengan frekuensi 1,2 / 2,0 / 2,5 / 3,5 Hz: selisih paling banyak 1", () => {
    for (const frek_hz of [1.2, 2.0, 2.5, 3.5]) {
      for (const benih of BENIH) {
        const { sampel, kebenaran } = buatSinyal({ aktivitas: "jalan", durasi_ms: 10_000, benih, frek_hz });
        const n = hitung(sampel);
        expect(Math.abs(n - kebenaran.langkah), `frek ${frek_hz} benih ${benih}: hitung ${n}, benar ${kebenaran.langkah}`).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe("DetektorLangkah: tidak ada alarm palsu", () => {
  it("diam: 0 langkah untuk benih 1-30", () => {
    for (const benih of BENIH) {
      const { sampel } = buatSinyal({ aktivitas: "diam", durasi_ms: 10_000, benih });
      expect(hitung(sampel), `benih ${benih}`).toBe(0);
    }
  });

  it("diam dengan derau 4x lebih besar tetap 0 langkah", () => {
    for (const benih of BENIH) {
      const { sampel } = buatSinyal({ aktivitas: "diam", durasi_ms: 10_000, benih, derau: 0.2 });
      expect(hitung(sampel), `benih ${benih}`).toBe(0);
    }
  });
});

describe("DetektorLangkah: batas jendela", () => {
  const sinyalUji = (aktivitas: OpsiSinyal["aktivitas"], benih: number) =>
    buatSinyal({ aktivitas, durasi_ms: 20_000, benih }).sampel;

  for (const aktivitas of ["jalan", "lari", "lompat", "kocok"] as const) {
    for (const windowMs of [500, 2000, 5000]) {
      it(`${aktivitas}: jumlah per jendela ${windowMs} ms dijumlahkan = memproses sekaligus`, () => {
        for (const benih of BENIH) {
          const semua = sinyalUji(aktivitas, benih);
          const jendela = jendelaDari(semua, windowMs);
          expect(jendela.length).toBeGreaterThan(0);
          const rata = jendela.flat();
          const sekaligus = hitung(rata);
          const d = new DetektorLangkah();
          const total = jendela.reduce((acc, j) => acc + d.proses(j), 0);
          expect(total, `benih ${benih}`).toBe(sekaligus);
        }
      });
    }

    it(`${aktivitas}: potongan acak (berbenih) dan 1 sampel per panggilan memberi total sama`, () => {
      for (const benih of BENIH) {
        const semua = sinyalUji(aktivitas, benih);
        const sekaligus = hitung(semua);

        const acak = acakBerbenih(benih * 7);
        const d = new DetektorLangkah();
        let total = 0;
        for (let i = 0; i < semua.length; ) {
          const ukuran = 1 + Math.floor(acak() * 120);
          total += d.proses(semua.slice(i, i + ukuran));
          i += ukuran;
        }
        expect(total, `potongan acak benih ${benih}`).toBe(sekaligus);

        const satu = new DetektorLangkah();
        let totalSatu = 0;
        for (const s of semua) totalSatu += satu.proses([s]);
        expect(totalSatu, `satu sampel benih ${benih}`).toBe(sekaligus);
      }
    });
  }
});

describe("DetektorLangkah: invarian orientasi HP", () => {
  const ubah = (sampel: Sampel[], f: (x: number, y: number, z: number) => [number, number, number]): Sampel[] =>
    sampel.map((s) => {
      const [x, y, z] = f(s.x, s.y, s.z);
      return { t: s.t, x, y, z };
    });

  const rotasi = (x: number, y: number, z: number): [number, number, number] => {
    const a = (37 * Math.PI) / 180;
    const b = (52 * Math.PI) / 180;
    // putar di sumbu z lalu sumbu x
    const x1 = x * Math.cos(a) - y * Math.sin(a);
    const y1 = x * Math.sin(a) + y * Math.cos(a);
    const y2 = y1 * Math.cos(b) - z * Math.sin(b);
    const z2 = y1 * Math.sin(b) + z * Math.cos(b);
    return [x1, y2, z2];
  };

  for (const aktivitas of ["jalan", "lari"] as const) {
    it(`${aktivitas}: tukar sumbu, rotasi, dan balik tanda memberi hasil sama`, () => {
      for (const benih of BENIH) {
        const { sampel } = buatSinyal({ aktivitas, durasi_ms: 10_000, benih });
        const asli = hitung(sampel);
        expect(hitung(ubah(sampel, (x, y, z) => [z, x, y])), `tukar sumbu benih ${benih}`).toBe(asli);
        expect(hitung(ubah(sampel, (x, y, z) => [y, z, x])), `tukar sumbu 2 benih ${benih}`).toBe(asli);
        expect(hitung(ubah(sampel, rotasi)), `rotasi benih ${benih}`).toBe(asli);
        expect(hitung(ubah(sampel, (x, y, z) => [-x, -y, -z])), `balik tanda benih ${benih}`).toBe(asli);
      }
    });
  }
});

describe("DetektorLangkah: batas skema telemetri per jendela", () => {
  for (const aktivitas of ["diam", "jalan", "lari", "lompat", "kocok"] as const) {
    for (const windowMs of [2000, 5000]) {
      it(`${aktivitas}: langkah per jendela ${windowMs} ms tidak lebih dari 50`, () => {
        for (const benih of BENIH) {
          const { sampel } = buatSinyal({ aktivitas, durasi_ms: 30_000, benih });
          const d = new DetektorLangkah();
          for (const j of jendelaDari(sampel, windowMs)) {
            expect(d.proses(j), `benih ${benih}`).toBeLessThanOrEqual(50);
          }
        }
      });
    }
  }
});

describe("DetektorLangkah: reset", () => {
  it("setelah reset, hasil sama dengan detektor baru", () => {
    for (const benih of [1, 2, 3, 4, 5]) {
      const a = buatSinyal({ aktivitas: "jalan", durasi_ms: 10_000, benih }).sampel;
      const b = buatSinyal({ aktivitas: "lari", durasi_ms: 10_000, benih, t0: 500 }).sampel;
      const d = new DetektorLangkah();
      d.proses(a);
      d.reset();
      expect(d.proses(b), `benih ${benih}`).toBe(hitung(b));
    }
  });

  it("reset di tengah gerakan (sedang di atas ambang) tidak menyisakan keadaan lama", () => {
    const sampel = dariBesar([G, G, G, G + 4, G + 4]);
    const d = new DetektorLangkah();
    expect(d.proses(sampel)).toBe(1);
    d.reset();
    expect(d.proses(sampel)).toBe(1);
  });

  it("reset pada detektor baru tidak mengubah apa pun", () => {
    const { sampel } = buatSinyal({ aktivitas: "jalan", durasi_ms: 10_000, benih: 3 });
    const d = new DetektorLangkah();
    d.reset();
    expect(d.proses(sampel)).toBe(hitung(sampel));
  });
});

describe("DetektorLangkah: kasus tepi buatan tangan", () => {
  const diamAwal = (n: number) => Array.from({ length: n }, () => G);

  it("array kosong menghasilkan 0 langkah", () => {
    expect(hitung([])).toBe(0);
  });

  it("satu sampel menghasilkan 0 langkah", () => {
    expect(hitung([{ t: 0, x: 0, y: 0, z: G + 10 }])).toBe(0);
  });

  it("array kosong di tengah rangkaian tidak mengubah keadaan", () => {
    const sampel = dariBesar([...diamAwal(10), G + 4, G + 4, G, G - 1]);
    const d = new DetektorLangkah();
    const a = d.proses(sampel.slice(0, 11));
    d.proses([]);
    const b = d.proses(sampel.slice(11));
    expect(a + b).toBe(hitung(sampel));
  });

  it("satu puncak jelas di atas ambang dihitung 1 langkah", () => {
    expect(hitung(dariBesar([...diamAwal(10), G + 3, G, G - 1, G]))).toBe(1);
  });

  it("naik di bawah ambang (1,2 m/s2) tidak dihitung", () => {
    expect(hitung(dariBesar([...diamAwal(10), G + 1.0, G, G - 1, G]))).toBe(0);
  });

  it("dua puncak berjarak 200 ms dihitung 1 langkah (jarak minimal 250 ms)", () => {
    // puncak di t=200 (indeks 10), turun, puncak lagi di t=400
    const besar = [...diamAwal(10), G + 3, G - 1, G - 1, G - 1, G - 1, G - 1, G - 1, G - 1, G - 1, G - 1, G + 3, G - 1];
    // indeks 10 -> t=200, indeks 20 -> t=400
    expect(hitung(dariBesar(besar))).toBe(1);
  });

  it("dua puncak berjarak 500 ms dihitung 2 langkah", () => {
    const besar = [...diamAwal(10), G + 3, ...Array(24).fill(G - 1), G + 3, G - 1];
    // puncak pertama indeks 10 (t=200), kedua indeks 35 (t=700)
    expect(hitung(dariBesar(besar))).toBe(2);
  });

  it("histeresis: puncak bergetar di atas ambang tanpa turun di bawah dasar dihitung 1 langkah", () => {
    const besar = [...diamAwal(10), G + 3, G + 2, G + 3.5, G + 2.5, G + 3, G + 2, G + 3.2, G + 2.8];
    expect(hitung(dariBesar(besar, 100))).toBe(1);
  });

  it("langkah yang terpotong di antara dua panggilan proses() tetap terhitung 1 kali", () => {
    const sampel = dariBesar([...diamAwal(10), G + 3, G + 3, G + 3, G, G - 1, G]);
    for (let potong = 1; potong < sampel.length; potong++) {
      const d = new DetektorLangkah();
      const total = d.proses(sampel.slice(0, potong)) + d.proses(sampel.slice(potong));
      expect(total, `dipotong di ${potong}`).toBe(1);
    }
  });
});
