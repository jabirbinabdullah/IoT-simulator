import { describe, expect, it } from "vitest";
import { pesanGalat } from "./pesan-galat.js";

describe("pesanGalat", () => {
  it.each([
    ["permintaan_tidak_valid", "Periksa isian kode dan nama."],
    ["nama_tidak_pantas", "Nama ini tidak bisa dipakai, pilih nama lain."],
    ["join_dikunci", "Join sedang ditutup dosen."],
    ["sesi_penuh", "Sesi sudah penuh. Beri tahu dosen."],
    ["kode_tidak_ditemukan", "Kode tidak ditemukan atau sesinya sudah selesai."],
    ["nama_dipakai", "Nama sudah dipakai. Pilih nama lain."],
    ["kesalahan_server", "Server bermasalah. Coba lagi."],
    ["jaringan", "Server tidak bisa dihubungi. Periksa internet, lalu coba lagi."],
  ])("%s", (kode, kalimat) => {
    expect(pesanGalat(kode)).toBe(kalimat);
  });

  it("terlalu_sering menyebut lama tunggu", () => {
    expect(pesanGalat("terlalu_sering", 7)).toBe("Terlalu banyak percobaan. Coba lagi dalam 7 detik.");
  });

  it.each(["payload_terlalu_besar", "toString", "__proto__", ""])("kode lain %j memakai kalimat umum", (kode) => {
    expect(pesanGalat(kode)).toBe("Gagal bergabung. Coba lagi.");
  });
});
