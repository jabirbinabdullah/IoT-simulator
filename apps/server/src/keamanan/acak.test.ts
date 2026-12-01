import { describe, expect, it } from "vitest";
import { ALFABET_KODE, idEntitas, idPendek, kodeJoin, POLA_ID, PANJANG_KODE } from "@iot/shared";
import { buatId, buatIdPendek, buatKodeJoin, PANJANG_ID, PANJANG_ID_PENDEK } from "./acak.js";

const SAMPEL = 3000;

describe("buatId", () => {
  it("lolos POLA_ID dan skema idEntitas, panjang 12", () => {
    for (let i = 0; i < 200; i++) {
      const id = buatId();
      expect(id).toHaveLength(PANJANG_ID);
      expect(POLA_ID.test(id)).toBe(true);
      expect(idEntitas.safeParse(id).success).toBe(true);
    }
  });
  it("semua 36 karakter alfabet muncul pada beberapa ribu sampel", () => {
    const lihat = new Set<string>();
    for (let i = 0; i < SAMPEL; i++) for (const c of buatId()) lihat.add(c);
    expect(lihat.size).toBe(36);
  });
  it("tidak ada bentrok pada 1000 ID", () => {
    const h = new Set<string>();
    for (let i = 0; i < 1000; i++) h.add(buatId());
    expect(h.size).toBe(1000);
  });
});

describe("buatIdPendek", () => {
  it("lolos skema idPendek, panjang 8", () => {
    for (let i = 0; i < 200; i++) {
      const id = buatIdPendek();
      expect(id).toHaveLength(PANJANG_ID_PENDEK);
      expect(idPendek.safeParse(id).success).toBe(true);
    }
  });
});

describe("buatKodeJoin", () => {
  it("lolos skema kodeJoin dan hanya memakai ALFABET_KODE", () => {
    for (let i = 0; i < 200; i++) {
      const k = buatKodeJoin();
      expect(k).toHaveLength(PANJANG_KODE);
      expect(kodeJoin.safeParse(k).success).toBe(true);
      for (const c of k) expect(ALFABET_KODE).toContain(c);
    }
  });
  it("semua karakter alfabet kode muncul pada beberapa ribu sampel", () => {
    const lihat = new Set<string>();
    for (let i = 0; i < SAMPEL; i++) for (const c of buatKodeJoin()) lihat.add(c);
    expect(lihat.size).toBe(ALFABET_KODE.length);
  });
  it("tidak memakai karakter yang mudah tertukar (0, O, 1, I, L)", () => {
    for (let i = 0; i < SAMPEL; i++) expect(buatKodeJoin()).not.toMatch(/[01OIL]/);
  });
});
