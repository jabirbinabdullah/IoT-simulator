import { describe, expect, it } from "vitest";
import { keputusanConnack } from "./connack.js";

describe("keputusanConnack", () => {
  it("5 (tidak berwenang): sesi tidak berlaku lagi", () => expect(keputusanConnack(5)).toBe("tidak_berlaku"));
  it.each([2, 6])("%i: bug di klien, jangan diulang", (kode) => expect(keputusanConnack(kode)).toBe("rusak"));
  it.each([3, "ECONNREFUSED", undefined])("%j: coba lagi", (kode) => expect(keputusanConnack(kode)).toBeNull());
});
