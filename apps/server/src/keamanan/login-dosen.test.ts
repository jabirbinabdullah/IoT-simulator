import { describe, expect, it } from "vitest";
import { DaftarLoginDosen, LAMA_LOGIN_MS, MAKS_LOGIN, cocokKataSandi } from "./login-dosen.js";

describe("cocokKataSandi", () => {
  it("kata sandi yang sama cocok", () => {
    expect(cocokKataSandi("kata-sandi-dosen-kuat", "kata-sandi-dosen-kuat")).toBe(true);
  });

  it("kata sandi berbeda satu huruf tidak cocok", () => {
    expect(cocokKataSandi("kata-sandi-dosen-kuaT", "kata-sandi-dosen-kuat")).toBe(false);
  });

  it("huruf besar dan kecil dibedakan", () => {
    expect(cocokKataSandi("ABC", "abc")).toBe(false);
  });

  it("panjang berbeda tidak melempar galat, hanya tidak cocok", () => {
    expect(() => cocokKataSandi("pendek", "kata-sandi-dosen-kuat")).not.toThrow();
    expect(cocokKataSandi("pendek", "kata-sandi-dosen-kuat")).toBe(false);
    expect(cocokKataSandi("kata-sandi-dosen-kuat-ditambah", "kata-sandi-dosen-kuat")).toBe(false);
    expect(cocokKataSandi("", "kata-sandi-dosen-kuat")).toBe(false);
    expect(cocokKataSandi("x".repeat(10_000), "kata-sandi-dosen-kuat")).toBe(false);
  });

  it("awalan dari kata sandi yang benar tidak cocok", () => {
    expect(cocokKataSandi("kata-sandi", "kata-sandi-dosen-kuat")).toBe(false);
  });

  it("karakter Unicode dibandingkan dengan benar", () => {
    expect(cocokKataSandi("sandi-é-日本", "sandi-é-日本")).toBe(true);
    expect(cocokKataSandi("sandi-é-日本", "sandi-e-日本")).toBe(false);
  });
});

describe("DaftarLoginDosen", () => {
  function buat() {
    const jam = { t: 1_000_000 };
    return { daftar: new DaftarLoginDosen(() => jam.t), jam };
  }

  it("LAMA_LOGIN_MS bernilai 8 jam", () => {
    expect(LAMA_LOGIN_MS).toBe(8 * 60 * 60 * 1000);
  });

  it("login baru menghasilkan token 64 hex yang sah", () => {
    const { daftar } = buat();
    const token = daftar.masuk();
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(daftar.sah(token)).toBe(true);
    expect(daftar.jumlah).toBe(1);
  });

  it("dua login menghasilkan token berbeda dan keduanya sah", () => {
    const { daftar } = buat();
    const a = daftar.masuk();
    const b = daftar.masuk();
    expect(a).not.toBe(b);
    expect(daftar.sah(a)).toBe(true);
    expect(daftar.sah(b)).toBe(true);
  });

  it("token palsu, kosong, atau bukan teks tidak sah", () => {
    const { daftar } = buat();
    daftar.masuk();
    expect(daftar.sah("a".repeat(64))).toBe(false);
    expect(daftar.sah("abc")).toBe(false);
    expect(daftar.sah("")).toBe(false);
    expect(daftar.sah(undefined)).toBe(false);
    expect(daftar.sah(null)).toBe(false);
    expect(daftar.sah(12345)).toBe(false);
    expect(daftar.sah({})).toBe(false);
  });

  it("keluar membuat token tidak sah lagi tanpa memengaruhi login lain", () => {
    const { daftar } = buat();
    const a = daftar.masuk();
    const b = daftar.masuk();
    daftar.keluar(a);
    expect(daftar.sah(a)).toBe(false);
    expect(daftar.sah(b)).toBe(true);
    expect(daftar.jumlah).toBe(1);
  });

  it("keluar dengan token tak dikenal atau bukan teks tidak melempar galat", () => {
    const { daftar } = buat();
    const a = daftar.masuk();
    expect(() => daftar.keluar("b".repeat(64))).not.toThrow();
    expect(() => daftar.keluar(undefined)).not.toThrow();
    expect(() => daftar.keluar(42)).not.toThrow();
    expect(daftar.sah(a)).toBe(true);
  });

  it("login sah sampai satu milidetik sebelum 8 jam, lalu kedaluwarsa tepat 8 jam", () => {
    const { daftar, jam } = buat();
    const token = daftar.masuk();
    jam.t += LAMA_LOGIN_MS - 1;
    expect(daftar.sah(token)).toBe(true);
    jam.t += 1;
    expect(daftar.sah(token)).toBe(false);
  });

  it("login yang kedaluwarsa dibuang dari ingatan saat dicek", () => {
    const { daftar, jam } = buat();
    const token = daftar.masuk();
    jam.t += LAMA_LOGIN_MS;
    daftar.sah(token);
    expect(daftar.jumlah).toBe(0);
  });

  it("jam mundur tidak membuat login kedaluwarsa lebih cepat", () => {
    const { daftar, jam } = buat();
    const token = daftar.masuk();
    jam.t -= 60_000;
    expect(daftar.sah(token)).toBe(true);
  });

  it("melebihi MAKS_LOGIN membuang login yang tertua", () => {
    const { daftar } = buat();
    const semua: string[] = [];
    for (let i = 0; i < MAKS_LOGIN + 1; i++) semua.push(daftar.masuk());
    expect(daftar.jumlah).toBe(MAKS_LOGIN);
    expect(daftar.sah(semua[0])).toBe(false);
    for (const t of semua.slice(1)) expect(daftar.sah(t)).toBe(true);
  });

  it("MAKS_LOGIN login masih muat semuanya", () => {
    const { daftar } = buat();
    const semua = Array.from({ length: MAKS_LOGIN }, () => daftar.masuk());
    expect(daftar.jumlah).toBe(MAKS_LOGIN);
    for (const t of semua) expect(daftar.sah(t)).toBe(true);
  });

  it("bersihkan membuang yang kedaluwarsa dan menyisakan yang masih berlaku", () => {
    const { daftar, jam } = buat();
    const lama = daftar.masuk();
    jam.t += LAMA_LOGIN_MS / 2;
    const baru = daftar.masuk();
    jam.t += LAMA_LOGIN_MS / 2; // yang lama tepat kedaluwarsa
    daftar.bersihkan();
    expect(daftar.jumlah).toBe(1);
    expect(daftar.sah(lama)).toBe(false);
    expect(daftar.sah(baru)).toBe(true);
  });

  it("bersihkan pada daftar kosong tidak melempar galat", () => {
    const { daftar } = buat();
    expect(() => daftar.bersihkan()).not.toThrow();
    expect(daftar.jumlah).toBe(0);
  });

  it("login kedaluwarsa tidak dihitung ke batas MAKS_LOGIN", () => {
    const { daftar, jam } = buat();
    const lama = Array.from({ length: MAKS_LOGIN }, () => daftar.masuk());
    jam.t += LAMA_LOGIN_MS;
    const baru = daftar.masuk();
    expect(daftar.jumlah).toBe(1);
    expect(daftar.sah(baru)).toBe(true);
    expect(daftar.sah(lama[0])).toBe(false);
  });
});
