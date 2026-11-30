import { describe, expect, it } from "vitest";
import { magnitude } from "./magnitude.js";

describe("magnitude", () => {
  it("HP diam telentang di meja: |a| sama dengan gravitasi", () => {
    expect(magnitude(0, 0, 9.81)).toBeCloseTo(9.81);
  });

  it("HP diam miring: |a| tetap gravitasi, tidak bergantung posisi", () => {
    const g = 9.81;
    const s = g / Math.sqrt(3);
    expect(magnitude(s, s, s)).toBeCloseTo(g);
  });

  it("jatuh bebas / fase melayang saat lompat: |a| mendekati nol", () => {
    expect(magnitude(0, 0, 0)).toBe(0);
  });
});
