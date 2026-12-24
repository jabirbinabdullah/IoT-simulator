import { describe, expect, it } from "vitest";
import { EmberToken } from "./pembatas-laju.js";

function buat(opsi: { kapasitas?: number; isiPerDetik?: number; maksKunci?: number } = {}) {
  const jam = { t: 1_000_000 };
  const ember = new EmberToken({
    kapasitas: opsi.kapasitas ?? 5,
    isiPerDetik: opsi.isiPerDetik ?? 1,
    maksKunci: opsi.maksKunci,
    jam: () => jam.t,
  });
  return { ember, jam };
}

describe("EmberToken: ledakan dan penolakan", () => {
  it("mengizinkan ledakan sampai kapasitas lalu menolak", () => {
    const { ember } = buat({ kapasitas: 5 });
    for (let i = 0; i < 5; i++) {
      const h = ember.ambil("a");
      expect(h.boleh).toBe(true);
      expect(h.tungguMs).toBe(0);
      expect(h.sisa).toBe(4 - i);
    }
    const tolak = ember.ambil("a");
    expect(tolak.boleh).toBe(false);
    expect(tolak.sisa).toBe(0);
  });

  it("tungguMs menunjukkan waktu sampai token cukup", () => {
    const { ember, jam } = buat({ kapasitas: 2, isiPerDetik: 2 });
    ember.ambil("a");
    ember.ambil("a");
    expect(ember.ambil("a").tungguMs).toBe(500); // 1 token / 2 per detik
    jam.t += 200;
    expect(ember.ambil("a").tungguMs).toBe(300);
  });

  it("jumlah > kapasitas tidak pernah bisa: tungguMs Infinity", () => {
    const { ember } = buat({ kapasitas: 3 });
    const h = ember.ambil("a", 4);
    expect(h.boleh).toBe(false);
    expect(h.tungguMs).toBe(Infinity);
  });

  it("mengambil beberapa token sekaligus", () => {
    const { ember } = buat({ kapasitas: 5 });
    expect(ember.ambil("a", 3).sisa).toBe(2);
    expect(ember.ambil("a", 3).boleh).toBe(false);
  });

  it("jumlah nol, negatif, atau bukan angka dilempar RangeError", () => {
    const { ember } = buat();
    expect(() => ember.ambil("a", 0)).toThrow(RangeError);
    expect(() => ember.ambil("a", -1)).toThrow(RangeError);
    expect(() => ember.ambil("a", NaN)).toThrow(RangeError);
    expect(() => ember.ambil("a", Infinity)).toThrow(RangeError);
  });
});

describe("EmberToken: isi ulang", () => {
  it("terisi sesuai isiPerDetik", () => {
    const { ember, jam } = buat({ kapasitas: 5, isiPerDetik: 1 });
    for (let i = 0; i < 5; i++) ember.ambil("a");
    expect(ember.ambil("a").boleh).toBe(false);
    jam.t += 1000;
    expect(ember.ambil("a").boleh).toBe(true);
    expect(ember.ambil("a").boleh).toBe(false);
    jam.t += 3000;
    expect(ember.ambil("a", 3).boleh).toBe(true);
  });

  it("tidak pernah melebihi kapasitas", () => {
    const { ember, jam } = buat({ kapasitas: 3, isiPerDetik: 10 });
    ember.ambil("a");
    jam.t += 3_600_000;
    expect(ember.ambil("a", 3).boleh).toBe(true);
    expect(ember.ambil("a").boleh).toBe(false);
  });

  it("jam mundur tidak menambah token", () => {
    const { ember, jam } = buat({ kapasitas: 2, isiPerDetik: 1 });
    ember.ambil("a");
    ember.ambil("a");
    jam.t -= 10_000;
    expect(ember.ambil("a").boleh).toBe(false);
  });

  it("setelah jam mundur jauh, isi ulang berjalan lagi dari jam baru (tidak membeku sampai jam menyusul)", () => {
    const { ember, jam } = buat({ kapasitas: 2, isiPerDetik: 1 });
    ember.ambil("a");
    ember.ambil("a");
    jam.t -= 3_600_000; // mundur 1 jam: tidak menambah token
    expect(ember.ambil("a").boleh).toBe(false);
    jam.t += 1_000; // 1 detik berjalan dari jam baru = 1 token
    expect(ember.ambil("a").boleh).toBe(true);
    expect(ember.ambil("a").boleh).toBe(false);
  });
});

describe("EmberToken: kunci terpisah", () => {
  it("ember tiap kunci tidak saling mengganggu", () => {
    const { ember } = buat({ kapasitas: 1 });
    expect(ember.ambil("a").boleh).toBe(true);
    expect(ember.ambil("a").boleh).toBe(false);
    expect(ember.ambil("b").boleh).toBe(true);
  });

  it("lupakan() mengembalikan kunci ke ember penuh", () => {
    const { ember } = buat({ kapasitas: 1 });
    ember.ambil("a");
    expect(ember.ambil("a").boleh).toBe(false);
    ember.lupakan("a");
    expect(ember.ambil("a").boleh).toBe(true);
  });

  it("lupakan() pada kunci yang tidak ada tidak apa-apa", () => {
    const { ember } = buat();
    expect(() => ember.lupakan("tidak-ada")).not.toThrow();
  });
});

describe("EmberToken: memori terbatas", () => {
  it("bersihkan() membuang ember yang sudah penuh lagi, menyisakan yang belum", () => {
    const { ember, jam } = buat({ kapasitas: 2, isiPerDetik: 1 });
    ember.ambil("a");
    ember.ambil("b");
    ember.ambil("b");
    expect(ember.ukuran).toBe(2);
    jam.t += 1000; // a penuh lagi, b baru 1 dari 2
    ember.bersihkan();
    expect(ember.ukuran).toBe(1);
    jam.t += 1000;
    ember.bersihkan();
    expect(ember.ukuran).toBe(0);
  });

  it("maksKunci membatasi ukuran dan membuang kunci tertua", () => {
    const { ember } = buat({ kapasitas: 1, maksKunci: 3 });
    for (const k of ["a", "b", "c", "d", "e"]) ember.ambil(k);
    expect(ember.ukuran).toBe(3);
    // "a" sudah terbuang -> mendapat ember baru penuh lagi
    expect(ember.ambil("a").boleh).toBe(true);
    expect(ember.ukuran).toBe(3);
  });

  it("maksKunci memprioritaskan membuang ember yang sudah penuh", () => {
    const { ember, jam } = buat({ kapasitas: 1, isiPerDetik: 1, maksKunci: 2 });
    ember.ambil("a");
    ember.ambil("b");
    jam.t += 1000; // keduanya penuh lagi
    ember.ambil("c");
    expect(ember.ukuran).toBe(1);
  });
});

describe("EmberToken: validasi konstruktor", () => {
  const dasar = { kapasitas: 1, isiPerDetik: 1 };
  it("menolak kapasitas tidak sah", () => {
    for (const k of [0, -1, NaN, Infinity]) {
      expect(() => new EmberToken({ ...dasar, kapasitas: k })).toThrow(RangeError);
    }
  });
  it("menolak isiPerDetik tidak sah", () => {
    for (const k of [0, -1, NaN, Infinity]) {
      expect(() => new EmberToken({ ...dasar, isiPerDetik: k })).toThrow(RangeError);
    }
  });
  it("menolak maksKunci tidak sah", () => {
    for (const k of [0, -1, 1.5, NaN]) {
      expect(() => new EmberToken({ ...dasar, maksKunci: k })).toThrow(RangeError);
    }
  });
  it("tanpa jam dan maksKunci tetap bisa dipakai (bawaan)", () => {
    const e = new EmberToken(dasar);
    expect(e.ambil("a").boleh).toBe(true);
  });
});

describe("EmberToken.tersedia: mengintip tanpa mengambil", () => {
  it("kunci baru dianggap penuh dan tidak ditambahkan ke ingatan", () => {
    const { ember } = buat({ kapasitas: 5 });
    const h = ember.tersedia("baru");
    expect(h).toEqual({ boleh: true, sisa: 5, tungguMs: 0 });
    expect(ember.ukuran).toBe(0);
  });

  it("mengintip berkali-kali tidak mengurangi token", () => {
    const { ember } = buat({ kapasitas: 3 });
    for (let i = 0; i < 10; i++) expect(ember.tersedia("a").boleh).toBe(true);
    for (let i = 0; i < 3; i++) expect(ember.ambil("a").boleh).toBe(true);
    expect(ember.ambil("a").boleh).toBe(false);
  });

  it("melaporkan sisa token sesudah pengambilan, tanpa mengubahnya", () => {
    const { ember } = buat({ kapasitas: 5 });
    ember.ambil("a");
    ember.ambil("a");
    expect(ember.tersedia("a").sisa).toBe(3);
    expect(ember.tersedia("a").sisa).toBe(3);
  });

  it("ember kosong: tidak boleh dan memberi waktu tunggu", () => {
    const { ember } = buat({ kapasitas: 2, isiPerDetik: 2 });
    ember.ambil("a");
    ember.ambil("a");
    const h = ember.tersedia("a");
    expect(h.boleh).toBe(false);
    expect(h.sisa).toBe(0);
    expect(h.tungguMs).toBe(500);
  });

  it("memperhitungkan isi ulang seiring waktu", () => {
    const { ember, jam } = buat({ kapasitas: 2, isiPerDetik: 1 });
    ember.ambil("a");
    ember.ambil("a");
    expect(ember.tersedia("a").boleh).toBe(false);
    jam.t += 1000;
    expect(ember.tersedia("a").boleh).toBe(true);
  });

  it("jumlah lebih besar dari kapasitas tidak pernah tersedia (Infinity)", () => {
    const { ember } = buat({ kapasitas: 3 });
    const h = ember.tersedia("a", 4);
    expect(h.boleh).toBe(false);
    expect(h.tungguMs).toBe(Infinity);
  });

  it("jam mundur tidak mengubah hasil intipan", () => {
    const { ember, jam } = buat({ kapasitas: 2, isiPerDetik: 1 });
    ember.ambil("a");
    ember.ambil("a");
    jam.t -= 5000;
    expect(ember.tersedia("a").boleh).toBe(false);
  });
});
