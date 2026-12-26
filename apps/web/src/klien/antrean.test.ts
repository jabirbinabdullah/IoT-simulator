import { describe, expect, it } from "vitest";
import { Antrean, MAKS_ANTREAN } from "./antrean.js";

describe("Antrean", () => {
  it("keluar satu per satu dari yang tertua, lalu kosong", () => {
    const a = new Antrean<number>();
    a.tambah(1);
    a.tambah(2);
    expect([a.ambil(), a.ambil(), a.ambil()]).toEqual([1, 2, undefined]);
  });
  it("penuh: yang tertua dibuang, tersisa 30", () => {
    const a = new Antrean<number>();
    for (let i = 0; i < 35; i++) a.tambah(i);
    const isi: number[] = [];
    for (let x = a.ambil(); x !== undefined; x = a.ambil()) isi.push(x);
    expect(MAKS_ANTREAN).toBe(30);
    expect(isi).toHaveLength(30);
    expect([isi[0], isi.at(-1)]).toEqual([5, 34]);
  });
});
