import { describe, expect, it } from "vitest";
import { skemaStatus } from "./status.js";

const lolos = (x: unknown) => skemaStatus.safeParse(x).success;

describe("skema status", () => {
  it("menerima contoh online dari dokumen", () => {
    expect(lolos({ v: 1, state: "online", ts: 1764480000000 })).toBe(true);
  });

  it("menerima Last Will (offline tanpa ts)", () => {
    expect(lolos({ v: 1, state: "offline" })).toBe(true);
  });

  it("menerima offline dengan ts", () => {
    expect(lolos({ v: 1, state: "offline", ts: 1764480000000 })).toBe(true);
  });

  it("menerima latar dengan ts", () => {
    expect(lolos({ v: 1, state: "latar", ts: 1764480000000 })).toBe(true);
  });

  it("menolak online tanpa ts", () => {
    expect(lolos({ v: 1, state: "online" })).toBe(false);
  });

  it("menolak latar tanpa ts", () => {
    expect(lolos({ v: 1, state: "latar" })).toBe(false);
  });

  it("menolak field asing", () => {
    expect(lolos({ v: 1, state: "online", ts: 1, extra: 1 })).toBe(false);
    expect(lolos({ v: 1, state: "offline", extra: 1 })).toBe(false);
    expect(lolos({ v: 1, state: "latar", ts: 1, extra: 1 })).toBe(false);
  });

  describe("clock_offset_ms", () => {
    it("diterima pada online", () => {
      expect(lolos({ v: 1, state: "online", ts: 1, clock_offset_ms: -120 })).toBe(true);
    });

    it("ditolak pada latar", () => {
      expect(lolos({ v: 1, state: "latar", ts: 1, clock_offset_ms: 5 })).toBe(false);
    });

    it("ditolak pada offline", () => {
      expect(lolos({ v: 1, state: "offline", clock_offset_ms: 5 })).toBe(false);
    });

    it("tepat di batas ±86.400.000 diterima, satu di luar ditolak", () => {
      const s = (c: number) => ({ v: 1, state: "online", ts: 1, clock_offset_ms: c });
      expect(lolos(s(86_400_000))).toBe(true);
      expect(lolos(s(-86_400_000))).toBe(true);
      expect(lolos(s(86_400_001))).toBe(false);
      expect(lolos(s(-86_400_001))).toBe(false);
    });

    it("menolak pecahan, string, NaN, Infinity, dan null", () => {
      const s = (c: unknown) => ({ v: 1, state: "online", ts: 1, clock_offset_ms: c });
      expect(lolos(s(1.5))).toBe(false);
      expect(lolos(s("100"))).toBe(false);
      expect(lolos(s(Number.NaN))).toBe(false);
      expect(lolos(s(Number.POSITIVE_INFINITY))).toBe(false);
      expect(lolos(s(null))).toBe(false);
    });
  });

  describe("tipe salah", () => {
    it("menolak state yang tidak dikenal", () => {
      expect(lolos({ v: 1, state: "tidur", ts: 1 })).toBe(false);
      expect(lolos({ v: 1, state: "ONLINE", ts: 1 })).toBe(false);
      expect(lolos({ v: 1, ts: 1 })).toBe(false);
    });

    it("menolak v selain 1", () => {
      expect(lolos({ v: 2, state: "online", ts: 1 })).toBe(false);
      expect(lolos({ state: "offline" })).toBe(false);
    });

    it("menolak ts yang salah tipe atau nilai", () => {
      expect(lolos({ v: 1, state: "online", ts: "1" })).toBe(false);
      expect(lolos({ v: 1, state: "online", ts: 1.5 })).toBe(false);
      expect(lolos({ v: 1, state: "online", ts: -1 })).toBe(false);
      expect(lolos({ v: 1, state: "online", ts: Number.NaN })).toBe(false);
      expect(lolos({ v: 1, state: "online", ts: Number.POSITIVE_INFINITY })).toBe(false);
      expect(lolos({ v: 1, state: "online", ts: null })).toBe(false);
      expect(lolos({ v: 1, state: "offline", ts: null })).toBe(false);
    });

    it("menolak masukan yang bukan objek", () => {
      for (const x of [null, undefined, "online", 1, []]) expect(lolos(x)).toBe(false);
    });
  });
});
