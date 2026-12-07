import { describe, expect, it } from "vitest";
import { WAKTU_MAKS } from "../konstanta.js";
import { skemaJoinJawaban } from "./rest.js";
import { skemaStatus } from "./status.js";
import { namaPanggilan, POLA_TANPA_KARAKTER_TERSEMBUNYI, teksTampil, waktu } from "./umum.js";
import { skemaPerintah } from "./perintah.js";
import { skemaBuatSesi, skemaPerintahDosen } from "./rest.js";
import { skemaSiaran } from "./siaran.js";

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

    // Diubah di review 2.9 (C6, disetujui lead): yang dihitung TOTAL angka, bukan deret berurutan.
    it("menerima paling banyak 4 angka walau dipisah huruf", () => {
      expect(lolos("12ab34")).toBe(true);
    });

    it("menolak 5 angka atau lebih walau dipisah huruf (NIM yang dipecah)", () => {
      expect(lolos("12ab345")).toBe(false);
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
      nickname: "Rina",
      mqtt_path: "/mqtt",
    };
    expect(skemaJoinJawaban.safeParse({ ...j, server_time: WAKTU_MAKS }).success).toBe(true);
    expect(skemaJoinJawaban.safeParse({ ...j, server_time: WAKTU_MAKS + 1 }).success).toBe(false);
  });
});

describe("namaPanggilan: angka dan huruf (review 2.9 C6, C7)", () => {
  const ok = (s: string) => namaPanggilan.safeParse(s).success;

  it.each(["Budi 2101 2345 67", "NIM.2101.2345", "a1b2c3d4e5", "Budi １２３４５", "ab①②③④⑤"])(
    "menolak nama dengan total angka 5 atau lebih di mana pun: %s",
    (s) => expect(ok(s)).toBe(false),
  );
  it.each(["Budi 2024", "R2D2", "12ab34"])("menerima nama dengan angka kurang dari 5: %s", (s) =>
    expect(ok(s)).toBe(true),
  );
  it.each(["...", "--", "_.", "12", "1.2"])("menolak nama tanpa huruf: %s", (s) =>
    expect(ok(s)).toBe(false),
  );
  it.each(["A.", "x1"])("menerima nama yang punya minimal satu huruf: %s", (s) =>
    expect(ok(s)).toBe(true),
  );
});

describe("POLA_TANPA_KARAKTER_TERSEMBUNYI: tambahan (review 2.9 C11)", () => {
  it.each(["a\u2028b", "a\u2029b", "a\udc00b", "a\ud800b", "\u115F", "\u1160", "\u3164", "\uFFA0", "\u2800"])(
    "menolak karakter tersembunyi tambahan %j",
    (s) => expect(POLA_TANPA_KARAKTER_TERSEMBUNYI.test(s)).toBe(false),
  );
  it.each(["👍", "❤️", "👍🏽", "Halo"])("tetap menerima emoji dan teks biasa %j", (s) =>
    expect(POLA_TANPA_KARAKTER_TERSEMBUNYI.test(s)).toBe(true),
  );
});

describe("teksTampil (review 2.9 C11, C12)", () => {
  const skema = teksTampil(20, "teks");
  const ok = (s: string) => skema.safeParse(s).success;

  it("menerima teks Indonesia, aksen, dan emoji", () => {
    for (const s of ["Halo semuanya", "José", "Pertemuan 5 — IoT", "👍", "e\u0301\u0302\u0303"]) {
      expect(ok(s)).toBe(true);
    }
  });
  it("menolak lebih dari maks karakter", () => expect(ok("a".repeat(21))).toBe(false));
  it("menerima tepat maks karakter", () => expect(ok("a".repeat(20))).toBe(true));
  it("menolak tumpukan 4 tanda kombinasi atau lebih (Zalgo)", () => {
    expect(ok("e\u0301\u0302\u0303\u0304")).toBe(false);
    expect(ok("a" + "\u0336".repeat(10))).toBe(false);
  });
  it("menolak teks hanya spasi atau hanya huruf kosong", () => {
    expect(ok("   ")).toBe(false);
    expect(ok("")).toBe(false);
    expect(ok("\u3164\u3164")).toBe(false);
  });
  it("menolak karakter tersembunyi", () => {
    expect(ok("a\nb")).toBe(false);
    expect(ok("a\u200Bb")).toBe(false);
  });
  it("menolak string 1 MB dengan cepat tanpa menjalankan regex", () => {
    const t0 = performance.now();
    expect(ok("a".repeat(1_000_000))).toBe(false);
    expect(ok("\u0301".repeat(1_000_000))).toBe(false);
    expect(performance.now() - t0).toBeLessThan(1000);
  });
});

// Review 3.2 T1: daftar putih huruf nama dipersempit ke ASCII + Latin-1 + Latin Extended-A.
describe("namaPanggilan: daftar putih huruf (review 3.2 T1)", () => {
  const ok = (s: string) => namaPanggilan.safeParse(s).success;

  it.each([
    ["Budǀ", "ǀ (U+01C0) mirip garis tegak"],
    ["Ꞵudi", "Ꞵ kapital (U+A7B4)"],
    ["ꞵudi", "ꞵ kecil (U+A7B5)"],
    ["Bǝdi", "ǝ (U+01DD) mirip e terbalik"],
    ["ʙudi", "ʙ small caps"],
    ["ᴅewi", "ᴅ small caps"],
    ["Bꭓ", "ꭓ (U+AB53)"],
    ["Buꞃi", "ꞃ (U+A783)"],
    ["Buꝺi", "ꝺ (U+A77A)"],
    ["Buꞅi", "ꞅ (U+A785)"],
  ])("menolak huruf Latin di luar daftar putih: %s (%s)", (s) => expect(ok(s)).toBe(false));

  it.each(["Ñoño", "José", "Zoë", "Łukasz", "Đorđe", "Ærø", "Øyvind", "Straße", "Şükrü", "Œuvre", "Ğül"])(
    "menerima nama Eropa beraksen yang wajar: %s",
    (s) => expect(ok(s)).toBe(true),
  );

  it("menolak tanda kali dan bagi di dalam nama", () => {
    expect(ok("Bu×di")).toBe(false);
    expect(ok("Bu÷di")).toBe(false);
  });
});

// Review 3.8c R-B (B6): teks wajib memuat karakter terlihat dan tidak boleh diawali tanda aksen.
describe("teksTampil: karakter terlihat dan awalan aksen (review 3.8c R-B)", () => {
  const DITOLAK = [
    ["\u034F", "hanya combining grapheme joiner"],
    ["\uFE0F", "hanya variation selector"],
    [" \u034F ", "spasi mengapit karakter tak terlihat"],
    ["\u0301abc", "diawali aksen"],
    ["\u034F\u034F\u034F", "tiga karakter tak terlihat"],
  ] as const;
  const DITERIMA = [
    ["Halo kelas", "teks biasa"],
    ["👍", "satu emoji"],
    ["!", "tanda baca saja"],
    ["7", "angka saja"],
    ["café", "huruf beraksen di tengah"],
    ["e\u0301", "huruf + aksen gabung"],
    ["こんにちは", "aksara non-Latin"],
  ] as const;

  const PESAN = { v: 1, id: "c7f2k9", ts: 1764480000000, type: "pesan" };
  const PENGUMUMAN = { v: 1, ts: 1764480000000, type: "pengumuman" };
  const permukaan: Array<[string, (s: string) => boolean]> = [
    ["teksTampil langsung", (s) => teksTampil(20, "teks").safeParse(s).success],
    ["skemaPerintah (pesan)", (s) => skemaPerintah.safeParse({ ...PESAN, text: s }).success],
    ["skemaSiaran (pengumuman)", (s) => skemaSiaran.safeParse({ ...PENGUMUMAN, text: s }).success],
    ["skemaPerintahDosen (pesan)", (s) => skemaPerintahDosen.safeParse({ to: "semua", type: "pesan", text: s }).success],
    ["skemaBuatSesi (judul)", (s) => skemaBuatSesi.safeParse({ title: s }).success],
  ];

  describe.each(permukaan)("%s", (_nama, ok) => {
    it.each(DITOLAK)("menolak %j (%s)", (s) => expect(ok(s)).toBe(false));
    it.each(DITERIMA)("menerima %j (%s)", (s) => expect(ok(s)).toBe(true));
  });

  it("teks beraksen yang diawali huruf tetap boleh walau aksen bertumpuk sampai 3", () => {
    expect(teksTampil(20, "teks").safeParse("e\u0301\u0302\u0303").success).toBe(true);
  });
});
