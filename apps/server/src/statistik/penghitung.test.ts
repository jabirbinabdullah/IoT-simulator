import { describe, expect, it } from "vitest";
import { BYTE_MENTAH_PER_SAMPEL_MAKS, MAKS_SAMPEL_WAKTU, MAKS_SESI, Penghitung, median } from "./penghitung.js";

describe("median", () => {
  it("daftar kosong menghasilkan 0", () => expect(median([])).toBe(0));
  it("satu elemen menghasilkan elemen itu", () => expect(median([7])).toBe(7));
  it("jumlah ganjil: nilai tengah setelah diurutkan", () => expect(median([9, 1, 5])).toBe(5));
  it("jumlah genap: rata-rata dua nilai tengah", () => expect(median([4, 1, 3, 2])).toBe(2.5));
  it("tidak mengubah urutan array masukan", () => {
    const a = [3, 1, 2];
    median(a);
    expect(a).toEqual([3, 1, 2]);
  });
});

describe("Penghitung: angka per selang", () => {
  it("sesi yang belum dikenal menghasilkan semua nol dan tidak dicatat", () => {
    const p = new Penghitung();
    expect(p.ambil("tidakada")).toEqual({
      pesanMasuk: 0,
      byteMasuk: 0,
      pesanKeluar: 0,
      sampel: 0,
      byteMentah: 0,
      barisDb: 0,
      waktuProsesP50: 0,
      ditolak: { acl: 0, schema: 0, rate: 0 },
    });
    expect(p.ukuran).toBe(0);
  });

  it("menjumlahkan semua jenis hitungan, lalu ambil() menolkan angka per selang", () => {
    const p = new Penghitung();
    p.pesanMasuk("s1", 100);
    p.pesanMasuk("s1", 50);
    p.pesanKeluar("s1");
    p.pesanKeluar("s1");
    p.pesanKeluar("s1");
    p.telemetri("s1", 10, 300);
    p.barisDb("s1", 4);
    p.waktuProses("s1", 2);
    expect(p.ambil("s1")).toMatchObject({
      pesanMasuk: 2,
      byteMasuk: 150,
      pesanKeluar: 3,
      sampel: 10,
      byteMentah: 300,
      barisDb: 4,
      waktuProsesP50: 2,
    });
    expect(p.ambil("s1")).toEqual({
      pesanMasuk: 0,
      byteMasuk: 0,
      pesanKeluar: 0,
      sampel: 0,
      byteMentah: 0,
      barisDb: 0,
      waktuProsesP50: 0,
      ditolak: { acl: 0, schema: 0, rate: 0 },
    });
  });

  it("D4: total ditolak tetap ada setelah ambil() dan terus bertambah", () => {
    const p = new Penghitung();
    p.tolak("s1", "acl");
    p.tolak("s1", "schema");
    p.tolak("s1", "schema");
    p.tolak("s1", "rate");
    expect(p.ambil("s1").ditolak).toEqual({ acl: 1, schema: 2, rate: 1 });
    expect(p.ambil("s1").ditolak).toEqual({ acl: 1, schema: 2, rate: 1 });
    p.tolak("s1", "rate");
    expect(p.ambil("s1").ditolak).toEqual({ acl: 1, schema: 2, rate: 2 });
  });

  it("hasil ambil() adalah salinan: mengubahnya tidak memengaruhi total", () => {
    const p = new Penghitung();
    p.tolak("s1", "acl");
    const a = p.ambil("s1");
    a.ditolak.acl = 999;
    expect(p.ambil("s1").ditolak.acl).toBe(1);
  });

  it("sesi dihitung terpisah", () => {
    const p = new Penghitung();
    p.pesanMasuk("s1", 10);
    p.tolak("s2", "acl");
    expect(p.ambil("s1").pesanMasuk).toBe(1);
    expect(p.ambil("s2").pesanMasuk).toBe(0);
    expect(p.ambil("s1").ditolak.acl).toBe(0);
    expect(p.ambil("s2").ditolak.acl).toBe(1);
  });

  it("T7: byte mentah dibatasi n x 64 per telemetri", () => {
    const p = new Penghitung();
    expect(BYTE_MENTAH_PER_SAMPEL_MAKS).toBe(64);
    p.telemetri("s1", 10, 1_000_000); // dibatasi 640
    p.telemetri("s1", 10, 100); // di bawah batas, apa adanya
    p.telemetri("s1", 0, 500); // n = 0 -> 0 byte
    const a = p.ambil("s1");
    expect(a.byteMentah).toBe(640 + 100);
    expect(a.sampel).toBe(20);
  });

  it("T7: tepat di batas n x 64 tidak dipotong", () => {
    const p = new Penghitung();
    p.telemetri("s1", 5, 320);
    expect(p.ambil("s1").byteMentah).toBe(320);
  });
});

describe("Penghitung: waktu proses", () => {
  it("median jumlah ganjil", () => {
    const p = new Penghitung();
    for (const x of [5, 1, 3]) p.waktuProses("s1", x);
    expect(p.ambil("s1").waktuProsesP50).toBe(3);
  });

  it("median jumlah genap", () => {
    const p = new Penghitung();
    for (const x of [1, 2, 3, 10]) p.waktuProses("s1", x);
    expect(p.ambil("s1").waktuProsesP50).toBe(2.5);
  });

  it("tanpa sampel: 0", () => {
    const p = new Penghitung();
    p.pesanMasuk("s1", 1);
    expect(p.ambil("s1").waktuProsesP50).toBe(0);
  });

  it("hanya 1000 sampel pertama per selang yang disimpan; selang berikutnya mulai lagi", () => {
    const p = new Penghitung();
    expect(MAKS_SAMPEL_WAKTU).toBe(1000);
    for (let i = 0; i < 1000; i++) p.waktuProses("s1", 1);
    for (let i = 0; i < 5000; i++) p.waktuProses("s1", 1000); // melewati batas, diabaikan
    expect(p.ambil("s1").waktuProsesP50).toBe(1);
    p.waktuProses("s1", 8);
    expect(p.ambil("s1").waktuProsesP50).toBe(8);
  });
});

describe("Penghitung: batas sesi dan lupakan", () => {
  it("lupakan membuang hitungan termasuk total ditolak", () => {
    const p = new Penghitung();
    p.tolak("s1", "acl");
    p.pesanMasuk("s1", 5);
    p.lupakan("s1");
    expect(p.ukuran).toBe(0);
    expect(p.ambil("s1").ditolak.acl).toBe(0);
    expect(p.ambil("s1").pesanMasuk).toBe(0);
  });

  it("lupakan sesi yang tidak ada tidak melempar galat", () => {
    const p = new Penghitung();
    expect(() => p.lupakan("tidakada")).not.toThrow();
  });

  it("paling banyak 100 sesi; sesi TERTUA dibuang saat sesi ke-101 masuk", () => {
    const p = new Penghitung();
    expect(MAKS_SESI).toBe(100);
    for (let i = 0; i < 100; i++) p.pesanMasuk(`s${i}`, i + 1);
    expect(p.ukuran).toBe(100);
    p.pesanMasuk("baru", 1);
    expect(p.ukuran).toBe(100);
    expect(p.ambil("s0").byteMasuk).toBe(0); // tertua terbuang
    expect(p.ambil("s1").byteMasuk).toBe(2); // yang lain masih ada
    expect(p.ambil("baru").pesanMasuk).toBe(1);
  });

  it("ambil() tidak mengubah urutan masuk: sesi tertua tetap yang dibuang", () => {
    const p = new Penghitung();
    for (let i = 0; i < 100; i++) p.pesanMasuk(`s${i}`, 1);
    p.ambil("s0"); // s0 tetap sesi tertua
    p.pesanMasuk("baru", 1);
    expect(p.ambil("s0").pesanMasuk).toBe(0);
    expect(p.ambil("s1").pesanMasuk).toBe(1);
  });

  it("sesi yang sudah ada tidak menyebabkan pembuangan saat penuh", () => {
    const p = new Penghitung();
    for (let i = 0; i < 100; i++) p.pesanMasuk(`s${i}`, 1);
    p.pesanMasuk("s50", 1);
    expect(p.ukuran).toBe(100);
    expect(p.ambil("s0").pesanMasuk).toBe(1);
  });
});
