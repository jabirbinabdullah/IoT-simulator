import { describe, expect, it } from "vitest";
import { G } from "../konstanta.js";
import { PengumpulJendela, type Jendela } from "./jendela.js";
import { buatSinyal, type Sampel } from "./sinyal.js";

const s = (t: number, x = 0, y = 0, z = G): Sampel => ({ t, x, y, z });

/** Masukkan semua sampel; kembalikan jendela yang selesai. */
function isiSemua(p: PengumpulJendela, sampel: Sampel[]): Jendela[] {
  const hasil: Jendela[] = [];
  for (const x of sampel) {
    const j = p.tambah(x);
    if (j) hasil.push(j);
  }
  return hasil;
}

describe("PengumpulJendela: konstruktor", () => {
  it("memakai 2000 ms bila tidak diberi nilai", () => {
    expect(new PengumpulJendela().window_ms).toBe(2000);
  });

  it.each([500, 5000, 2000])("menerima window_ms %i", (v) => {
    expect(new PengumpulJendela(v).window_ms).toBe(v);
  });

  it.each([499, 5001, 1500.5, NaN, Infinity, 0, -2000])("menolak window_ms %s dengan RangeError", (v) => {
    expect(() => new PengumpulJendela(v)).toThrow(RangeError);
  });
});

describe("PengumpulJendela: batas jendela", () => {
  it("jendela pertama dimulai dari t sampel pertama", () => {
    const p = new PengumpulJendela(1000);
    p.tambah(s(5000));
    const j = p.tambah(s(6000));
    expect(j).not.toBeNull();
    expect(j!.mulai).toBe(5000);
    expect(j!.akhir).toBe(6000);
    expect(j!.window_ms).toBe(1000);
  });

  it("belum menyerahkan jendela selama t masih di bawah akhir", () => {
    const p = new PengumpulJendela(1000);
    expect(p.tambah(s(0))).toBeNull();
    expect(p.tambah(s(500))).toBeNull();
    expect(p.tambah(s(999))).toBeNull();
  });

  it("sampel tepat di akhir masuk jendela berikutnya (setengah-terbuka)", () => {
    const p = new PengumpulJendela(1000);
    const j1 = isiSemua(p, [s(0), s(400), s(999), s(1000)]);
    expect(j1).toHaveLength(1);
    expect(j1[0]!.sampel.map((x) => x.t)).toEqual([0, 400, 999]);
    const j2 = p.tambah(s(2000));
    expect(j2!.mulai).toBe(1000);
    expect(j2!.sampel.map((x) => x.t)).toEqual([1000]);
  });

  it("jendela berurutan rapat: mulai berikutnya = akhir sebelumnya", () => {
    const p = new PengumpulJendela(2000);
    const { sampel } = buatSinyal({ aktivitas: "jalan", durasi_ms: 10000, benih: 3, t0: 1234 });
    const hasil = isiSemua(p, sampel);
    expect(hasil.length).toBeGreaterThanOrEqual(4);
    for (let i = 1; i < hasil.length; i++) {
      expect(hasil[i]!.mulai).toBe(hasil[i - 1]!.akhir);
    }
    expect(hasil[0]!.mulai).toBe(sampel[0]!.t);
  });

  it("tidak ada sampel hilang atau ganda pada sinyal 10 detik", () => {
    const p = new PengumpulJendela(2000);
    const { sampel } = buatSinyal({ aktivitas: "lari", durasi_ms: 10000, benih: 5 });
    const hasil = isiSemua(p, sampel);
    const diserahkan = hasil.flatMap((j) => j.sampel);
    // sampel yang masih tertahan = yang belum diserahkan; harus awalan terpisah dari sisa
    const tertahan = sampel.length - diserahkan.length;
    expect(tertahan).toBeGreaterThanOrEqual(0);
    expect(diserahkan.length + tertahan).toBe(sampel.length);
    // urutan dan identitas sama dengan masukan (tidak ada ganda)
    expect(diserahkan).toEqual(sampel.slice(0, diserahkan.length));
    expect(new Set(diserahkan.map((x) => x.t)).size).toBe(diserahkan.length);
    // setiap sampel berada dalam [mulai, akhir) jendelanya
    for (const j of hasil) {
      expect(j.sampel.length).toBeGreaterThan(0);
      for (const x of j.sampel) {
        expect(x.t).toBeGreaterThanOrEqual(j.mulai);
        expect(x.t).toBeLessThan(j.akhir);
      }
    }
  });

  it("jumlah sampel per jendela 2000 ms pada 50 Hz sekitar 100 (±1)", () => {
    const p = new PengumpulJendela(2000);
    const { sampel } = buatSinyal({ aktivitas: "diam", durasi_ms: 10000, benih: 2 });
    const hasil = isiSemua(p, sampel);
    expect(hasil.length).toBeGreaterThan(0);
    for (const j of hasil) {
      expect(Math.abs(j.sampel.length - 100)).toBeLessThanOrEqual(1);
    }
  });
});

describe("PengumpulJendela: jeda panjang", () => {
  it("jeda lebih dari 2 jendela: jendela lama diserahkan, jendela baru mulai dari sampel itu, tanpa jendela kosong", () => {
    const p = new PengumpulJendela(1000);
    const hasil: Jendela[] = [];
    const catat = (x: Sampel) => {
      const j = p.tambah(x);
      if (j) hasil.push(j);
    };
    [0, 100, 200].forEach((t) => catat(s(t)));
    catat(s(10_000)); // jeda 10 detik
    expect(hasil).toHaveLength(1);
    expect(hasil[0]!.mulai).toBe(0);
    expect(hasil[0]!.sampel.map((x) => x.t)).toEqual([0, 100, 200]);

    catat(s(10_500));
    catat(s(11_000)); // menutup jendela yang mulai di 10000
    expect(hasil).toHaveLength(2);
    expect(hasil[1]!.mulai).toBe(10_000);
    expect(hasil[1]!.akhir).toBe(11_000);
    expect(hasil[1]!.sampel.map((x) => x.t)).toEqual([10_000, 10_500]);
    expect(hasil.every((j) => j.sampel.length > 0)).toBe(true);
  });

  it("lompat tepat satu jendela ke depan tetap rapat", () => {
    const p = new PengumpulJendela(1000);
    p.tambah(s(0));
    const j1 = p.tambah(s(1500))!;
    expect(j1.akhir).toBe(1000);
    const j2 = p.tambah(s(2000))!;
    expect(j2.mulai).toBe(1000);
    expect(j2.sampel.map((x) => x.t)).toEqual([1500]);
  });
});

describe("PengumpulJendela: sampel rusak", () => {
  it.each([
    ["t NaN", { t: NaN, x: 0, y: 0, z: G }],
    ["t Infinity", { t: Infinity, x: 0, y: 0, z: G }],
    ["x NaN", { t: 150, x: NaN, y: 0, z: G }],
    ["y Infinity", { t: 150, x: 0, y: Infinity, z: G }],
    ["z -Infinity", { t: 150, x: 0, y: 0, z: -Infinity }],
  ])("membuang sampel dengan %s tanpa merusak jendela", (_nama, rusak) => {
    const p = new PengumpulJendela(1000);
    p.tambah(s(0));
    p.tambah(s(100));
    expect(p.tambah(rusak)).toBeNull();
    expect(p.dibuang).toBe(1);
    const j = p.tambah(s(1000))!;
    expect(j.sampel.map((x) => x.t)).toEqual([0, 100]);
    expect(p.dibuang).toBe(1);
  });

  it("membuang sampel dengan t mundur", () => {
    const p = new PengumpulJendela(1000);
    p.tambah(s(100));
    p.tambah(s(200));
    expect(p.tambah(s(150))).toBeNull();
    expect(p.dibuang).toBe(1);
    const j = p.tambah(s(1100))!;
    expect(j.sampel.map((x) => x.t)).toEqual([100, 200]);
  });

  it("membuang sampel dengan t sama", () => {
    const p = new PengumpulJendela(1000);
    p.tambah(s(100));
    expect(p.tambah(s(100, 9, 9, 9))).toBeNull();
    expect(p.dibuang).toBe(1);
    const j = p.tambah(s(1100))!;
    expect(j.sampel).toHaveLength(1);
    expect(j.sampel[0]!.x).toBe(0);
  });

  it("sampel rusak sebagai sampel pertama tidak memulai jendela", () => {
    const p = new PengumpulJendela(1000);
    p.tambah(s(NaN));
    expect(p.dibuang).toBe(1);
    p.tambah(s(500));
    const j = p.tambah(s(1500))!;
    expect(j.mulai).toBe(500);
  });

  it("sampel mundur di jendela berikutnya tidak menggeser batas", () => {
    const p = new PengumpulJendela(1000);
    isiSemua(p, [s(0), s(1000)]);
    p.tambah(s(900)); // mundur
    expect(p.dibuang).toBe(1);
    const j = p.tambah(s(2000))!;
    expect(j.mulai).toBe(1000);
    expect(j.sampel.map((x) => x.t)).toEqual([1000]);
  });
});

describe("PengumpulJendela: reset", () => {
  it("reset membuang isi dan sampel berikutnya memulai jendela baru", () => {
    const p = new PengumpulJendela(1000);
    p.tambah(s(0));
    p.tambah(s(500));
    p.reset();
    p.tambah(s(300)); // waktu "mundur" tetap diterima karena sudah reset
    expect(p.dibuang).toBe(0);
    const j = p.tambah(s(1300))!;
    expect(j.mulai).toBe(300);
    expect(j.sampel.map((x) => x.t)).toEqual([300]);
  });

  it("reset pada pengumpul kosong tidak error", () => {
    const p = new PengumpulJendela();
    expect(() => p.reset()).not.toThrow();
  });
});
