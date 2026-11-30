import { describe, expect, it } from "vitest";
import {
  AKTIVITAS,
  ALFABET_KODE,
  AMBANG,
  JENDELA_MAKS_MS,
  JENDELA_MIN_MS,
  JENDELA_MS,
  PANJANG_KODE,
} from "./konstanta.js";

describe("alfabet kode join", () => {
  it("tidak mengandung karakter yang mudah tertukar: 0, O, 1, I, L", () => {
    for (const c of ["0", "O", "1", "I", "L"]) {
      expect(ALFABET_KODE).not.toContain(c);
    }
  });

  it("panjangnya 31 karakter", () => {
    expect(ALFABET_KODE).toHaveLength(31);
  });

  it("tidak ada karakter duplikat", () => {
    expect(new Set(ALFABET_KODE).size).toBe(ALFABET_KODE.length);
  });

  it("hanya berisi huruf besar dan angka", () => {
    expect(ALFABET_KODE).toMatch(/^[A-Z0-9]+$/);
  });

  it("panjang kode join adalah 6", () => {
    expect(PANJANG_KODE).toBe(6);
  });
});

describe("daftar aktivitas", () => {
  it("persis 5 nilai sesuai skema pesan", () => {
    expect([...AKTIVITAS]).toEqual(["diam", "jalan", "lari", "lompat", "tidak_diketahui"]);
  });
});

describe("ambang klasifikasi", () => {
  it("batas atas frekuensi jalan sama dengan batas bawah frekuensi lari", () => {
    expect(AMBANG.jalan.frek_maks).toBe(AMBANG.lari.frek_min);
  });

  it("std diam < std jalan < std lari", () => {
    expect(AMBANG.diam.std_maks).toBeLessThan(AMBANG.jalan.std_min);
    expect(AMBANG.jalan.std_min).toBeLessThan(AMBANG.lari.std_min);
  });

  it("fase melayang di bawah 1 g dan puncak pendaratan di atas 1 g", () => {
    expect(AMBANG.lompat.melayang_g).toBeLessThan(1);
    expect(1).toBeLessThan(AMBANG.lompat.puncak_g);
  });

  it("rentang frekuensi jalan masuk akal: min < maks", () => {
    expect(AMBANG.jalan.frek_min).toBeLessThan(AMBANG.jalan.frek_maks);
  });
});

describe("jendela edge", () => {
  it("batas minimum <= bawaan <= batas maksimum", () => {
    expect(JENDELA_MIN_MS).toBeLessThanOrEqual(JENDELA_MS);
    expect(JENDELA_MS).toBeLessThanOrEqual(JENDELA_MAKS_MS);
  });
});
