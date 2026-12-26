import { describe, expect, it } from "vitest";
import { Antrean, MAKS_ANTREAN } from "./antrean.js";

describe("Antrean", () => {
  it("keluar berurutan dari yang tertua, lalu kosong", () => {
    const a = new Antrean<number>();
    a.tambah(1);
    a.tambah(2);
    expect(a.kuras()).toEqual([1, 2]);
    expect(a.kuras()).toEqual([]);
  });
  it("penuh: yang tertua dibuang, tersisa 30", () => {
    const a = new Antrean<number>();
    for (let i = 0; i < 35; i++) a.tambah(i);
    const isi = a.kuras();
    expect(MAKS_ANTREAN).toBe(30);
    expect(isi).toHaveLength(30);
    expect([isi[0], isi.at(-1)]).toEqual([5, 34]);
  });
});
