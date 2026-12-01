import { describe, expect, it } from "vitest";
import { WAKTU_MAKS } from "../konstanta.js";
import { skemaJoinJawaban } from "./rest.js";
import { skemaStatus } from "./status.js";
import { namaPanggilan, POLA_TANPA_KARAKTER_TERSEMBUNYI, waktu } from "./umum.js";

const lolos = (x: unknown) => namaPanggilan.safeParse(x).success;

describe("namaPanggilan", () => {
  describe("normalisasi NFKC", () => {
    it("huruf lebar diterima dan hasilnya menjadi huruf biasa", () => {
      const hasil = namaPanggilan.safeParse("Ｂｕｄｉ");
      expect(hasil.success).toBe(true);
      expect(hasil.data).toBe("Budi");
    });

    it("huruf dengan tanda gabung menjadi satu huruf beraksen", () => {
      const hasil = namaPanggilan.safeParse("Ñono");
      expect(hasil.success).toBe(true);
      expect(hasil.data).toBe("Ñono");
    });
  });

  describe("hanya aksara Latin", () => {
    it("menolak huruf Sirilik yang mirip huruf Latin", () => {
      expect(lolos("Вudi")).toBe(false);
    });

    it("menolak nama beraksara Sirilik, Han, dan Jawa", () => {
      for (const n of ["Андрей", "李小龙", "ꦧꦸꦢꦶ"]) expect(lolos(n), n).toBe(false);
    });

    it("menolak nama campuran Latin dan Yunani", () => {
      expect(lolos("Rinaα")).toBe(false);
    });

    it("menerima huruf Latin beraksen", () => {
      for (const n of ["Ñoño", "José", "Zoë"]) expect(lolos(n), n).toBe(true);
    });
  });

  describe("angka", () => {
    it("menerima angka 0-9", () => {
      expect(lolos("Rina09")).toBe(true);
    });

    it("menolak angka Arab-Indic", () => {
      expect(lolos("Rina٣")).toBe(false);
    });
  });

  describe("batas panjang dan spasi", () => {
    it("panjang 2 dan 20 diterima, 1 dan 21 ditolak", () => {
      expect(lolos("ab")).toBe(true);
      expect(lolos("a".repeat(20))).toBe(true);
      expect(lolos("a")).toBe(false);
      expect(lolos("a".repeat(21))).toBe(false);
      expect(lolos("")).toBe(false);
    });

    it("spasi di tepi ditolak, spasi di tengah diterima", () => {
      expect(lolos(" Rina")).toBe(false);
      expect(lolos("Rina ")).toBe(false);
      expect(lolos("Rina Putri")).toBe(true);
    });

    it("string 10000 karakter ditolak dengan cepat", () => {
      const mulai = performance.now();
      expect(lolos("a".repeat(10000))).toBe(false);
      expect(lolos("a ".repeat(5000))).toBe(false);
      expect(performance.now() - mulai).toBeLessThan(200);
    });

    it("menolak bukan string", () => {
      expect(lolos(null)).toBe(false);
      expect(lolos(123)).toBe(false);
    });
  });

  describe("deret angka panjang (mirip NIM)", () => {
    it("menolak 5 angka atau lebih berturut-turut", () => {
      expect(lolos("1234567890")).toBe(false);
      expect(lolos("Rina12345")).toBe(false);
    });

    it("menerima 4 angka berturut-turut", () => {
      expect(lolos("Rina2024")).toBe(true);
    });

    it("menolak angka lebar yang menjadi 5 angka setelah NFKC", () => {
      expect(lolos("Rina１２３４５")).toBe(false);
    });

    it("menerima angka yang dipisah huruf", () => {
      expect(lolos("12ab345")).toBe(true);
    });
  });
});

describe("POLA_TANPA_KARAKTER_TERSEMBUNYI", () => {
  it("menerima teks biasa, beraksen, dan emoji tunggal", () => {
    for (const s of ["", "Halo dunia", "José", "👍"]) {
      expect(POLA_TANPA_KARAKTER_TERSEMBUNYI.test(s), s).toBe(true);
    }
  });

  it("menolak karakter kontrol dan format", () => {
    for (const s of ["a​b", "a‮b", "a\nb", "a\tb", "a\u0000b"]) {
      expect(POLA_TANPA_KARAKTER_TERSEMBUNYI.test(s), JSON.stringify(s)).toBe(false);
    }
  });
});

describe("waktu (review 2.9)", () => {
  it("menerima ts = WAKTU_MAKS dan 0, menolak WAKTU_MAKS + 1 dan negatif", () => {
    expect(waktu.safeParse(WAKTU_MAKS).success).toBe(true);
    expect(waktu.safeParse(0).success).toBe(true);
    expect(waktu.safeParse(WAKTU_MAKS + 1).success).toBe(false);
    expect(waktu.safeParse(-1).success).toBe(false);
  });

  it("status menolak ts melewati WAKTU_MAKS", () => {
    expect(skemaStatus.safeParse({ v: 1, state: "online", ts: WAKTU_MAKS }).success).toBe(true);
    expect(skemaStatus.safeParse({ v: 1, state: "online", ts: WAKTU_MAKS + 1 }).success).toBe(false);
  });

  it("join jawaban menolak server_time melewati WAKTU_MAKS", () => {
    const j = {
      device_id: "a8k2m9x0q1",
      token: "0123456789abcdef".repeat(4),
      session_id: "s4n8w2p6",
      session_title: "IoT",
      mqtt_path: "/mqtt",
    };
    expect(skemaJoinJawaban.safeParse({ ...j, server_time: WAKTU_MAKS }).success).toBe(true);
    expect(skemaJoinJawaban.safeParse({ ...j, server_time: WAKTU_MAKS + 1 }).success).toBe(false);
  });
});
