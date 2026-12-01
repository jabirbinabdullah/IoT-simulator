import { describe, expect, it } from "vitest";
import { cekNama, kerangkaNama, mengandungKataKasar } from "./nama.js";
import { KATA_KASAR_SUBSTRING, KATA_KASAR_UTUH } from "./kata-kasar.js";

describe("kerangkaNama: nama yang tampak sama disatukan", () => {
  it("variasi tampilan 'Budi' semuanya menjadi 'budi'", () => {
    for (const n of ["Budi", "Budı", "ʙudi", "Búdi", "BUDI", "Ｂｕｄｉ", "  Budi  "]) {
      expect(kerangkaNama(n)).toBe("budi");
    }
  });
  it("I kapital, l kecil, dan 1 disamakan", () => {
    expect(kerangkaNama("BUDI")).toBe(kerangkaNama("Budl"));
    expect(kerangkaNama("Budi")).toBe(kerangkaNama("Bud1"));
    expect(kerangkaNama("Ali")).toBe(kerangkaNama("AII"));
  });
  it("O kapital dan angka 0 disamakan", () => {
    expect(kerangkaNama("Rokhmat")).toBe(kerangkaNama("R0khmat"));
    expect(kerangkaNama("DONI")).toBe(kerangkaNama("D0ni"));
  });
  it("'rn' disamakan dengan 'm', 'vv' dengan 'w'", () => {
    expect(kerangkaNama("Maya")).toBe(kerangkaNama("Rnaya"));
    expect(kerangkaNama("Wawan")).toBe(kerangkaNama("Vvavvan"));
  });
  it("spasi berulang diringkas dan ujung dipangkas", () => {
    expect(kerangkaNama("Budi    Santoso")).toBe("budi santoso");
    expect(kerangkaNama("\tBudi \n Santoso ")).toBe("budi santoso");
  });
  it("nama berbeda tetap berbeda", () => {
    expect(kerangkaNama("Budi")).not.toBe(kerangkaNama("Budo"));
    expect(kerangkaNama("Budi")).not.toBe(kerangkaNama("Bud"));
    expect(kerangkaNama("Ani")).not.toBe(kerangkaNama("Ana"));
    expect(kerangkaNama("Budi Santoso")).not.toBe(kerangkaNama("BudiSantoso"));
  });
  it("string kosong menghasilkan string kosong", () => {
    expect(kerangkaNama("")).toBe("");
  });
});

describe("mengandungKataKasar: menangkap yang kasar", () => {
  const harusTertangkap = [
    "k0nt01",
    "KONTOI",
    "budikontol",
    "k.o.n.t.o.l",
    "anjiiing",
    "a s u",
    "Budi Asu",
    "b1tch",
    "Asu",
    "ASU",
    "4nj1ng",
    "f_u_c_k",
    "Sh1t",
    "Budi-Tai",
  ];
  for (const n of harusTertangkap) {
    it(`menangkap "${n}"`, () => {
      expect(mengandungKataKasar(n)).toBe(true);
    });
  }
});

describe("mengandungKataKasar: tidak salah tangkap nama wajar", () => {
  const wajar = [
    "Pasundan", "Kasur", "Basuki", "Sasuke", "Taufik", "Lilis", "Ilham", "Dewi Kasih",
    "Analisa", "Cokro", "Scunthorpe", "Grape", "Tasya", "Asuka",
    "Budi", "Siti Aminah", "Agus", "Putri", "Bagus Santoso", "Rizky", "Dimas",
  ];
  for (const n of wajar) {
    it(`tidak menangkap "${n}"`, () => {
      expect(mengandungKataKasar(n)).toBe(false);
    });
  }
});

describe("daftar kata kasar lengkap", () => {
  it("setiap kata SUBSTRING tertangkap, sendirian maupun tertanam", () => {
    for (const k of KATA_KASAR_SUBSTRING) {
      expect(mengandungKataKasar(k), k).toBe(true);
      expect(mengandungKataKasar(`budi${k}`), `budi${k}`).toBe(true);
    }
  });
  it("setiap kata UTUH tertangkap sendirian dan sebagai satu kata di dalam nama", () => {
    for (const k of KATA_KASAR_UTUH) {
      expect(mengandungKataKasar(k), k).toBe(true);
      expect(mengandungKataKasar(`Budi ${k}`), `Budi ${k}`).toBe(true);
    }
  });
});

describe("cekNama", () => {
  it("nama wajar: ok dengan kerangkanya", () => {
    expect(cekNama("Budi")).toEqual({ ok: true, kerangka: "budi" });
    expect(cekNama("BÚDI")).toEqual({ ok: true, kerangka: "budi" });
  });
  it("nama kasar: ditolak dengan alasan nama_tidak_pantas", () => {
    expect(cekNama("k0nt0l")).toEqual({ ok: false, alasan: "nama_tidak_pantas" });
    expect(cekNama("Budi Asu")).toEqual({ ok: false, alasan: "nama_tidak_pantas" });
  });
});
