import { describe, expect, it } from "vitest";
import { kodeDariAlamat } from "./kode-alamat.js";

describe("kodeDariAlamat", () => {
  it("mengambil kode dari #k= dan menjadikannya kapital", () => {
    expect(kodeDariAlamat("#k=k7p2qx")).toBe("K7P2QX");
  });
  it("tetap menemukan k di antara parameter lain", () => {
    expect(kodeDariAlamat("#x=1&k=K7P2QX")).toBe("K7P2QX");
  });
  // "" = ada k= tetapi rusak: bukan "alamat tanpa kode", jadi simpanan lama tidak dipakai.
  it.each(["#k=", "#k=123", "#k=K7P2Q0", "#k=%E0%A4%A"])("mengembalikan teks kosong untuk %j", (hash) => {
    expect(kodeDariAlamat(hash)).toBe("");
  });
  it.each(["", "#", "#K7P2QX"])(
    "mengembalikan null (tanpa kode) untuk %j",
    (hash) => {
      expect(kodeDariAlamat(hash)).toBeNull();
    },
  );
});
