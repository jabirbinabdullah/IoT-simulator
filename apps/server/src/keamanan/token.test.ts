import { describe, expect, it } from "vitest";
import { BYTE_TOKEN, bentukTokenSah, buatToken, cocokToken, hashToken } from "./token.js";

describe("buatToken", () => {
  it("menghasilkan 64 karakter hex huruf kecil (sesuai skemaJoinJawaban)", () => {
    const t = buatToken();
    expect(t).toHaveLength(64);
    expect(t).toMatch(/^[0-9a-f]{64}$/);
    expect(BYTE_TOKEN).toBe(32);
  });

  it("1000 token semuanya unik", () => {
    const himpunan = new Set<string>();
    for (let i = 0; i < 1000; i++) himpunan.add(buatToken());
    expect(himpunan.size).toBe(1000);
  });
});

describe("bentukTokenSah", () => {
  it("menerima token buatan sendiri", () => {
    expect(bentukTokenSah(buatToken())).toBe(true);
  });
  it("menolak bukan string, terlalu pendek/panjang, dan karakter terlarang", () => {
    expect(bentukTokenSah(undefined)).toBe(false);
    expect(bentukTokenSah(123)).toBe(false);
    expect(bentukTokenSah(null)).toBe(false);
    expect(bentukTokenSah("a".repeat(63))).toBe(false);
    expect(bentukTokenSah("a".repeat(65))).toBe(false);
    expect(bentukTokenSah("A".repeat(64))).toBe(false); // hanya huruf kecil
    expect(bentukTokenSah("g".repeat(64))).toBe(false); // bukan hex
    expect(bentukTokenSah("a".repeat(63) + "=")).toBe(false);
    expect(bentukTokenSah("a".repeat(64))).toBe(true);
    expect(bentukTokenSah("")).toBe(false);
  });
});

describe("hashToken", () => {
  it("sesuai vektor uji SHA-256 untuk 'abc'", () => {
    expect(hashToken("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
  it("sesuai vektor uji untuk string kosong", () => {
    expect(hashToken("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  });
  it("selalu 64 karakter hex dan deterministik", () => {
    const t = buatToken();
    expect(hashToken(t)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken(t)).toBe(hashToken(t));
  });
});

describe("cocokToken", () => {
  it("true untuk token dan hash yang pasangannya benar", () => {
    const t = buatToken();
    expect(cocokToken(t, hashToken(t))).toBe(true);
  });
  it("false untuk token milik orang lain", () => {
    const t = buatToken();
    expect(cocokToken(buatToken(), hashToken(t))).toBe(false);
  });
  it("false (tanpa throw) untuk masukan non-string", () => {
    const h = hashToken(buatToken());
    for (const x of [undefined, null, 42, {}, [], true]) {
      expect(() => cocokToken(x, h)).not.toThrow();
      expect(cocokToken(x, h)).toBe(false);
    }
  });
  it("false (tanpa throw) untuk token terlalu panjang", () => {
    const h = hashToken(buatToken());
    expect(cocokToken("a".repeat(100_000), h)).toBe(false);
  });
  it("false (tanpa throw) untuk hash tersimpan yang rusak", () => {
    const t = buatToken();
    for (const h of ["", "xyz", "ab".repeat(31), "ab".repeat(33), hashToken(t).toUpperCase(), "g".repeat(64)]) {
      expect(() => cocokToken(t, h)).not.toThrow();
      expect(cocokToken(t, h)).toBe(false);
    }
  });
});
