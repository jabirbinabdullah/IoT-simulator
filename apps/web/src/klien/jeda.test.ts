import { describe, expect, it } from "vitest";
import { JEDA_STABIL_MS, jedaSambungUlang } from "./jeda.js";

const HAMPIR_SATU = 0.999999;

describe("jedaSambungUlang", () => {
  it.each([
    [0, 1000],
    [1, 2000],
    [2, 4000],
    [3, 8000],
    [4, 16000],
    [5, 30000],
    [50, 30000],
    [5000, 30000],
  ])("percobaan %i: batas atas %i ms", (percobaan, batas) => {
    expect(jedaSambungUlang(percobaan, () => HAMPIR_SATU)).toBe(batas);
  });
  it("dipilih acak dari 0 sampai batas", () => {
    expect(jedaSambungUlang(3, () => 0)).toBe(0);
    expect(jedaSambungUlang(3, () => 0.5)).toBe(4000);
  });
  it("koneksi dianggap stabil sesudah 30 detik", () => expect(JEDA_STABIL_MS).toBe(30_000));
});
