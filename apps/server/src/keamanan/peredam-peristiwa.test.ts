import { describe, expect, it } from "vitest";
import { PeredamPeristiwa, SELANG_PEREDAM_MS } from "./peredam-peristiwa.js";

function buat(selangMs?: number, catatGalat?: (d: string) => boolean) {
  const jam = { t: 1_000_000 };
  const catatan: Array<{ data: string; berulang: number }> = [];
  const p = new PeredamPeristiwa<string>({
    jam: () => jam.t,
    catat: (data, berulang) => {
      if (catatGalat?.(data)) throw new Error("gagal catat");
      catatan.push({ data, berulang });
    },
    ...(selangMs !== undefined ? { selangMs } : {}),
  });
  return { p, jam, catatan };
}

describe("PeredamPeristiwa: lapor", () => {
  it("selang bawaan 60 detik", () => {
    expect(SELANG_PEREDAM_MS).toBe(60_000);
  });

  it("lapor pertama dicatat dengan berulang 0", () => {
    const { p, catatan } = buat();
    expect(p.lapor("k", "a")).toBe(true);
    expect(catatan).toEqual([{ data: "a", berulang: 0 }]);
  });

  it("lapor dalam selang diredam (false) dan tidak dicatat", () => {
    const { p, jam, catatan } = buat();
    p.lapor("k", "a");
    jam.t += 59_999;
    expect(p.lapor("k", "b")).toBe(false);
    expect(catatan).toHaveLength(1);
  });

  it("lapor setelah selang dicatat dengan berulang sebanyak yang diredam", () => {
    const { p, jam, catatan } = buat();
    p.lapor("k", "a");
    p.lapor("k", "b");
    p.lapor("k", "c");
    p.lapor("k", "d");
    jam.t += 60_000;
    expect(p.lapor("k", "e")).toBe(true);
    expect(catatan[1]).toEqual({ data: "e", berulang: 3 });
  });

  it("kunci berbeda dihitung terpisah", () => {
    const { p, catatan } = buat();
    expect(p.lapor("x", "a")).toBe(true);
    expect(p.lapor("y", "b")).toBe(true);
    expect(catatan).toHaveLength(2);
    expect(p.ukuran).toBe(2);
  });

  it("jam mundur dianggap selang sudah lewat", () => {
    const { p, jam, catatan } = buat();
    p.lapor("k", "a");
    p.lapor("k", "b");
    jam.t -= 5_000;
    expect(p.lapor("k", "c")).toBe(true);
    expect(catatan[1]).toEqual({ data: "c", berulang: 1 });
  });

  it("selang kustom dipakai", () => {
    const { p, jam } = buat(1000);
    p.lapor("k", "a");
    jam.t += 999;
    expect(p.lapor("k", "b")).toBe(false);
    jam.t += 1;
    expect(p.lapor("k", "c")).toBe(true);
  });
});

describe("PeredamPeristiwa: bersihkan (R-3)", () => {
  it("sebelum selang lewat tidak menghapus atau mencatat apa pun", () => {
    const { p, jam, catatan } = buat();
    p.lapor("k", "a");
    p.lapor("k", "b");
    jam.t += 59_999;
    p.bersihkan();
    expect(p.ukuran).toBe(1);
    expect(catatan).toHaveLength(1);
  });

  it("setelah selang: entri dengan diredam>0 dicatat sekali dengan berulang=n lalu dihapus", () => {
    const { p, jam, catatan } = buat();
    p.lapor("k", "a");
    p.lapor("k", "b");
    p.lapor("k", "terbaru");
    jam.t += 60_000;
    p.bersihkan();
    expect(catatan).toEqual([
      { data: "a", berulang: 0 },
      { data: "terbaru", berulang: 2 },
    ]);
    expect(p.ukuran).toBe(0);
    p.bersihkan();
    expect(catatan).toHaveLength(2);
  });

  it("entri tanpa yang diredam dihapus tanpa mencatat", () => {
    const { p, jam, catatan } = buat();
    p.lapor("k", "a");
    jam.t += 60_000;
    p.bersihkan();
    expect(p.ukuran).toBe(0);
    expect(catatan).toHaveLength(1);
  });

  it("setelah flush, lapor berikutnya berulang 0 (tidak dihitung ganda)", () => {
    const { p, jam, catatan } = buat();
    p.lapor("k", "a");
    p.lapor("k", "b");
    jam.t += 60_000;
    p.bersihkan();
    jam.t += 1000;
    expect(p.lapor("k", "c")).toBe(true);
    expect(catatan[2]).toEqual({ data: "c", berulang: 0 });
  });

  it("galat dari catat saat bersihkan tidak menghentikan entri lain", () => {
    const { p, jam, catatan } = buat(undefined, (d) => d === "rusak");
    p.lapor("k1", "rusak0");
    p.lapor("k1", "rusak");
    p.lapor("k2", "ok0");
    p.lapor("k2", "ok");
    jam.t += 60_000;
    expect(() => p.bersihkan()).not.toThrow();
    expect(p.ukuran).toBe(0);
    expect(catatan.find((c) => c.data === "ok")).toEqual({ data: "ok", berulang: 1 });
  });

  it("jam mundur: bersihkan juga membuang entri", () => {
    const { p, jam } = buat();
    p.lapor("k", "a");
    jam.t -= 1;
    p.bersihkan();
    expect(p.ukuran).toBe(0);
  });
});

describe("PeredamPeristiwa: lupakan dan ukuran", () => {
  it("lupakan menghapus entri yang cocok tanpa mencatat", () => {
    const { p, catatan } = buat();
    p.lapor("a", "sesi1");
    p.lapor("a", "sesi1");
    p.lapor("b", "sesi2");
    expect(p.ukuran).toBe(2);
    p.lupakan((d) => d === "sesi1");
    expect(p.ukuran).toBe(1);
    expect(catatan).toHaveLength(2);
    expect(p.lapor("a", "sesi1")).toBe(true);
  });

  it("ukuran 0 pada awal", () => {
    expect(buat().p.ukuran).toBe(0);
  });
});
