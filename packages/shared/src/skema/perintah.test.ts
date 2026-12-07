import { describe, expect, it } from "vitest";
import { skemaPerintah } from "./perintah.js";

const lolos = (x: unknown) => skemaPerintah.safeParse(x).success;

const DASAR = { v: 1, id: "c7f2k9", ts: 1764480000000 };
/** Contoh persis dari docs/skema-pesan.md §3. */
const GETAR = { v: 1, id: "c7f2k9", ts: 1764480000000, type: "getar", pattern: [200, 100, 200] };
const WARNA = { ...DASAR, type: "warna", color: "#ff8800", duration_ms: 3000 };
const PESAN = { ...DASAR, type: "pesan", text: "Coba lompat lebih tinggi!" };
const SELESAI = { ...DASAR, type: "tantangan_selesai", challenge_id: "h3m1x8", rank: 1 };
const KELUAR = { ...DASAR, type: "dikeluarkan" };

describe("skema perintah", () => {
  describe("contoh valid", () => {
    it("menerima getar dari dokumen", () => expect(lolos(GETAR)).toBe(true));
    it("menerima warna", () => expect(lolos(WARNA)).toBe(true));
    it("menerima pesan", () => expect(lolos(PESAN)).toBe(true));
    it("menerima tantangan_selesai dengan peringkat", () => expect(lolos(SELESAI)).toBe(true));
    it("menerima tantangan_selesai dengan rank null (kolektif)", () => {
      expect(lolos({ ...SELESAI, rank: null })).toBe(true);
    });
    it("menerima dikeluarkan", () => expect(lolos(KELUAR)).toBe(true));
  });

  describe("field asing", () => {
    it("ditolak pada semua jenis perintah", () => {
      for (const p of [GETAR, WARNA, PESAN, SELESAI, KELUAR]) {
        expect(lolos({ ...p, extra: 1 }), p.type).toBe(false);
      }
    });

    it("dikeluarkan dengan field tambahan ditolak", () => {
      expect(lolos({ ...KELUAR, reason: "nakal" })).toBe(false);
    });

    it("field milik jenis lain ditolak (getar membawa text)", () => {
      expect(lolos({ ...GETAR, text: "halo" })).toBe(false);
      expect(lolos({ ...PESAN, pattern: [100] })).toBe(false);
    });
  });

  describe("header umum", () => {
    it("menolak v selain 1", () => {
      expect(lolos({ ...GETAR, v: 2 })).toBe(false);
    });

    it("menolak id yang salah bentuk", () => {
      expect(lolos({ ...GETAR, id: "abcde" })).toBe(false); // 5
      expect(lolos({ ...GETAR, id: "abcdef" })).toBe(true); // 6
      expect(lolos({ ...GETAR, id: "a".repeat(16) })).toBe(true); // 16
      expect(lolos({ ...GETAR, id: "a".repeat(17) })).toBe(false); // 17
      expect(lolos({ ...GETAR, id: "ABCDEF" })).toBe(false); // huruf besar
      expect(lolos({ ...GETAR, id: "abc-ef" })).toBe(false);
      expect(lolos({ ...GETAR, id: 123456 })).toBe(false);
      expect(lolos({ ...GETAR, id: null })).toBe(false);
    });

    it("menolak ts salah", () => {
      expect(lolos({ ...GETAR, ts: "1" })).toBe(false);
      expect(lolos({ ...GETAR, ts: 1.5 })).toBe(false);
      expect(lolos({ ...GETAR, ts: -1 })).toBe(false);
      expect(lolos({ ...GETAR, ts: Number.NaN })).toBe(false);
      expect(lolos({ ...GETAR, ts: Number.POSITIVE_INFINITY })).toBe(false);
      expect(lolos({ ...GETAR, ts: null })).toBe(false);
    });

    it("menolak type yang tidak dikenal atau hilang", () => {
      expect(lolos({ ...DASAR, type: "meledak" })).toBe(false);
      expect(lolos({ ...DASAR })).toBe(false);
    });
  });

  describe("getar", () => {
    it("pattern 10 elemen diterima, 11 elemen ditolak", () => {
      expect(lolos({ ...GETAR, pattern: Array(10).fill(100) })).toBe(true);
      expect(lolos({ ...GETAR, pattern: Array(11).fill(100) })).toBe(false);
    });

    it("elemen 1000 diterima, 1001 ditolak", () => {
      expect(lolos({ ...GETAR, pattern: [1000] })).toBe(true);
      expect(lolos({ ...GETAR, pattern: [1001] })).toBe(false);
    });

    it("elemen 0 diterima, -1 ditolak", () => {
      expect(lolos({ ...GETAR, pattern: [0] })).toBe(true);
      expect(lolos({ ...GETAR, pattern: [-1] })).toBe(false);
    });

    it("array satu elemen diterima, array kosong ditolak", () => {
      expect(lolos({ ...GETAR, pattern: [50] })).toBe(true);
      expect(lolos({ ...GETAR, pattern: [] })).toBe(false);
    });

    it("menolak elemen bertipe salah", () => {
      expect(lolos({ ...GETAR, pattern: ["200"] })).toBe(false);
      expect(lolos({ ...GETAR, pattern: [1.5] })).toBe(false);
      expect(lolos({ ...GETAR, pattern: [Number.NaN] })).toBe(false);
      expect(lolos({ ...GETAR, pattern: [Number.POSITIVE_INFINITY] })).toBe(false);
      expect(lolos({ ...GETAR, pattern: [null] })).toBe(false);
    });

    it("menolak pattern yang bukan array atau hilang", () => {
      expect(lolos({ ...GETAR, pattern: 200 })).toBe(false);
      expect(lolos({ ...GETAR, pattern: null })).toBe(false);
      const { pattern: _p, ...tanpa } = GETAR;
      expect(lolos(tanpa)).toBe(false);
    });
  });

  describe("warna", () => {
    it("menerima #FF8800 (huruf besar) dan #ff8800", () => {
      expect(lolos({ ...WARNA, color: "#FF8800" })).toBe(true);
      expect(lolos({ ...WARNA, color: "#ff8800" })).toBe(true);
    });

    it("menolak warna salah bentuk", () => {
      for (const c of ["#ff880", "#ff88000", "red", "ff8800", "#gg8800", "#ff 800", "", null, 0xff8800]) {
        expect(lolos({ ...WARNA, color: c }), String(c)).toBe(false);
      }
    });

    it("duration_ms 10000 diterima, 10001 ditolak", () => {
      expect(lolos({ ...WARNA, duration_ms: 10000 })).toBe(true);
      expect(lolos({ ...WARNA, duration_ms: 10001 })).toBe(false);
    });

    it("duration_ms 1 diterima, 0 ditolak", () => {
      expect(lolos({ ...WARNA, duration_ms: 1 })).toBe(true);
      expect(lolos({ ...WARNA, duration_ms: 0 })).toBe(false);
    });

    it("duration_ms bertipe salah ditolak", () => {
      expect(lolos({ ...WARNA, duration_ms: "3000" })).toBe(false);
      expect(lolos({ ...WARNA, duration_ms: 1.5 })).toBe(false);
      expect(lolos({ ...WARNA, duration_ms: Number.NaN })).toBe(false);
      expect(lolos({ ...WARNA, duration_ms: Number.POSITIVE_INFINITY })).toBe(false);
      expect(lolos({ ...WARNA, duration_ms: null })).toBe(false);
    });
  });

  describe("pesan", () => {
    it("text 120 karakter diterima, 121 ditolak", () => {
      expect(lolos({ ...PESAN, text: "a".repeat(120) })).toBe(true);
      expect(lolos({ ...PESAN, text: "a".repeat(121) })).toBe(false);
    });

    it("text 1 karakter diterima, kosong ditolak", () => {
      expect(lolos({ ...PESAN, text: "a" })).toBe(true);
      expect(lolos({ ...PESAN, text: "" })).toBe(false);
    });

    it("text yang hanya spasi ditolak", () => {
      expect(lolos({ ...PESAN, text: "   " })).toBe(false);
      expect(lolos({ ...PESAN, text: "\n\t " })).toBe(false);
    });

    it("text bertipe salah ditolak", () => {
      expect(lolos({ ...PESAN, text: 123 })).toBe(false);
      expect(lolos({ ...PESAN, text: null })).toBe(false);
    });

    it("text yang hanya berisi zero-width space ditolak", () => {
      expect(lolos({ ...PESAN, text: "​" })).toBe(false);
    });

    it("text berisi karakter tersembunyi ditolak", () => {
      for (const t of ["a‮b", "a\nb", "a\tb", "a\u0000b", "a​b"]) {
        expect(lolos({ ...PESAN, text: t }), JSON.stringify(t)).toBe(false);
      }
    });

    it("text biasa dengan emoji tunggal dan huruf beraksen diterima", () => {
      expect(lolos({ ...PESAN, text: "Mantap 👍" })).toBe(true);
      expect(lolos({ ...PESAN, text: "Café Zoë José" })).toBe(true);
    });
  });

  describe("tantangan_selesai", () => {
    it("rank 1 diterima, 0 dan negatif ditolak", () => {
      expect(lolos({ ...SELESAI, rank: 1 })).toBe(true);
      expect(lolos({ ...SELESAI, rank: 0 })).toBe(false);
      expect(lolos({ ...SELESAI, rank: -1 })).toBe(false);
    });

    it("rank pecahan, string, NaN ditolak", () => {
      expect(lolos({ ...SELESAI, rank: 1.5 })).toBe(false);
      expect(lolos({ ...SELESAI, rank: "1" })).toBe(false);
      expect(lolos({ ...SELESAI, rank: Number.NaN })).toBe(false);
    });

    it("rank hilang ditolak (harus eksplisit angka atau null)", () => {
      const { rank: _r, ...tanpa } = SELESAI;
      expect(lolos(tanpa)).toBe(false);
    });

    it("challenge_id harus ID pendek yang sah", () => {
      expect(lolos({ ...SELESAI, challenge_id: "abc" })).toBe(false);
      expect(lolos({ ...SELESAI, challenge_id: "H3M1X8" })).toBe(false);
      expect(lolos({ ...SELESAI, challenge_id: null })).toBe(false);
    });
  });

  it("menolak masukan yang bukan objek", () => {
    for (const x of [null, undefined, "getar", 1, []]) expect(lolos(x)).toBe(false);
  });
});

describe("perintah nama_diganti (3.8d, K12)", () => {
  const NAMA = { ...DASAR, type: "nama_diganti", nickname: "Budi" };

  it("menerima nama panggilan yang sah", () => {
    expect(lolos(NAMA)).toBe(true);
    expect(lolos({ ...NAMA, nickname: "Café Zoë" })).toBe(true);
  });

  it("menolak nickname yang hilang, kosong, atau bukan teks", () => {
    const { nickname: _n, ...tanpa } = NAMA;
    expect(lolos(tanpa)).toBe(false);
    for (const n of ["", "   ", 123, null, ["Budi"]]) {
      expect(lolos({ ...NAMA, nickname: n }), String(n)).toBe(false);
    }
  });

  it("menolak nickname yang terlalu panjang atau berisi karakter tersembunyi", () => {
    expect(lolos({ ...NAMA, nickname: "a".repeat(200) })).toBe(false);
    for (const n of ["a‮b", "a\nb", "a\u0000b", "a​b"]) {
      expect(lolos({ ...NAMA, nickname: n }), JSON.stringify(n)).toBe(false);
    }
  });

  it("menolak field tambahan", () => {
    expect(lolos({ ...NAMA, reason: "kasar" })).toBe(false);
  });

  it("menormalkan nama lebar penuh ke NFKC", () => {
    const hasil = skemaPerintah.safeParse({ ...NAMA, nickname: "Ｂｕｄｉ" });
    expect(hasil.success).toBe(true);
    if (hasil.success && hasil.data.type === "nama_diganti") expect(hasil.data.nickname).toBe("Budi");
  });
});

describe("teks pesan perintah (review 2.9)", () => {
  const pesan = (text: string) => lolos({ ...PESAN, text });

  it("menerima teks biasa, aksen, dan emoji", () => {
    for (const s of ["Coba lompat lebih tinggi!", "José", "Pertemuan 5 — IoT", "👍", "e\u0301\u0302\u0303"]) {
      expect(pesan(s)).toBe(true);
    }
  });
  it("menolak teks lebih dari 120 karakter, termasuk 1 MB, dengan cepat", () => {
    expect(pesan("a".repeat(120))).toBe(true);
    expect(pesan("a".repeat(121))).toBe(false);
    const t0 = performance.now();
    expect(pesan("a".repeat(1_000_000))).toBe(false);
    expect(performance.now() - t0).toBeLessThan(1000);
  });
  it("menolak tumpukan tanda aksen (Zalgo)", () => {
    expect(pesan("a" + "\u0336".repeat(10))).toBe(false);
    expect(pesan("e\u0301\u0302\u0303\u0304")).toBe(false);
  });
  it("menolak karakter tersembunyi baru dan huruf kosong", () => {
    for (const s of ["a\u2028b", "a\u2029b", "a\udc00", "a\ud800", "\u3164\u3164", "\u2800", "\u115F", "\uFFA0"]) {
      expect(pesan(s)).toBe(false);
    }
  });
  it("menolak teks kosong atau hanya spasi", () => {
    expect(pesan("")).toBe(false);
    expect(pesan("   ")).toBe(false);
  });
});
