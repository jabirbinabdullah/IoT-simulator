import { beforeEach, describe, expect, it } from "vitest";
import { BATAS_LANGKAH, BATAS_LOMPATAN } from "../ingest/layanan-ingest.js";
import { AMBANG_DIAM, JEDA_AWAL_MS, MesinTantangan, PLAFON_PER_DETIK } from "./mesin-tantangan.js";

const T0 = 1_000_000;
let kini = T0;
let m: MesinTantangan;

beforeEach(() => {
  kini = T0;
  m = new MesinTantangan(() => kini);
});

const mulaiLompat = (target = 10, durasiMs = 600_000, sesi = "s1", id = "t1") =>
  m.mulai(sesi, { id, kind: "lompat_n", target, durasiMs, onlineAwal: 0 });

/** Progres seorang HP, dibaca lewat leaderboard (0 bila tidak tampil). */
function progresDari(id: string, sesi = "s1"): number {
  const lb = m.leaderboard(sesi, new Map([[id, id]]), 10);
  return lb?.find((e) => e.nickname === id)?.value ?? 0;
}

describe("konstanta aturan", () => {
  it("plafon dan jeda awal sesuai keputusan lead", () => {
    expect(PLAFON_PER_DETIK).toEqual({ lompat_n: 3, langkah_n: 4 });
    expect(JEDA_AWAL_MS).toBe(2000);
    expect(AMBANG_DIAM).toBe(0.9);
  });
});

describe("plafon progres (T8/K1)", () => {
  it("180 lompatan tepat saat mulai tidak menambah progres sama sekali", () => {
    mulaiLompat(10);
    expect(m.telemetri("s1", "hp1", { langkah: 0, lompatan: 180 })).toEqual([]);
    expect(progresDari("hp1")).toBe(0);
  });

  it("180 lompatan dalam satu pesan tidak menyelesaikan target 10", () => {
    mulaiLompat(10);
    kini = T0 + 1000;
    const aksi = m.telemetri("s1", "hp1", { langkah: 0, lompatan: 180 });
    expect(aksi).toEqual([]);
    expect(progresDari("hp1")).toBe(3);
    expect(m.ringkasan("s1")?.completed).toBe(0);
  });

  it("progres tidak pernah melebihi floor(3 x detik sejak titik mulai)", () => {
    mulaiLompat(1000);
    kini = T0 + 500;
    m.telemetri("s1", "hp1", { langkah: 0, lompatan: 180 });
    expect(progresDari("hp1")).toBe(1); // floor(3 x 0,5)
    kini = T0 + 4000;
    m.telemetri("s1", "hp1", { langkah: 0, lompatan: 180 });
    expect(progresDari("hp1")).toBe(12); // floor(3 x 4)
  });

  it("kelebihan dibuang, tidak ditabung", () => {
    mulaiLompat(10);
    kini = T0 + 1000;
    m.telemetri("s1", "hp1", { langkah: 0, lompatan: 180 });
    expect(progresDari("hp1")).toBe(3);
    kini = T0 + 21_000;
    m.telemetri("s1", "hp1", { langkah: 0, lompatan: 0 });
    expect(progresDari("hp1")).toBe(3);
    // Satu lompatan lagi hanya menambah satu, bukan memakai "tabungan" 180.
    m.telemetri("s1", "hp1", { langkah: 0, lompatan: 1 });
    expect(progresDari("hp1")).toBe(4);
  });

  it("HP yang baru muncul di tengah tantangan mulai dari kini - 2000 (paling banyak 6 pada pesan pertama)", () => {
    mulaiLompat(10);
    kini = T0 + 30_000;
    const aksi = m.telemetri("s1", "hpBaru", { langkah: 0, lompatan: 180 });
    expect(aksi).toEqual([]);
    expect(progresDari("hpBaru")).toBe(6);
  });

  it("langkah_n memakai 4 per detik dan field langkah", () => {
    m.mulai("s1", { id: "t1", kind: "langkah_n", target: 100, durasiMs: 600_000, onlineAwal: 0 });
    kini = T0 + 1000;
    m.telemetri("s1", "hp1", { langkah: 50, lompatan: 0 });
    expect(progresDari("hp1")).toBe(4);
  });

  it("langkah_n mengabaikan lompatan, dan lompat_n mengabaikan langkah", () => {
    m.mulai("s1", { id: "t1", kind: "langkah_n", target: 100, durasiMs: 600_000, onlineAwal: 0 });
    kini = T0 + 1000;
    m.telemetri("s1", "hp1", { langkah: 0, lompatan: 50 });
    expect(progresDari("hp1")).toBe(0);

    const m2 = new MesinTantangan(() => kini);
    m2.mulai("x", { id: "t", kind: "lompat_n", target: 100, durasiMs: 600_000, onlineAwal: 0 });
    m2.telemetri("x", "hp1", { langkah: 50, lompatan: 0 });
    expect(m2.leaderboard("x", new Map([["hp1", "a"]]), 10)).toEqual([]);
  });
});

describe("HP menyelesaikan tantangan", () => {
  it("aksi hp_selesai berpangkat 1, 2, 3 menurut urutan selesai", () => {
    mulaiLompat(3);
    kini = T0 + 1000;
    const a = m.telemetri("s1", "hpA", { langkah: 0, lompatan: 3 });
    const b = m.telemetri("s1", "hpB", { langkah: 0, lompatan: 3 });
    const c = m.telemetri("s1", "hpC", { langkah: 0, lompatan: 3 });
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({
      jenis: "hp_selesai",
      sesiId: "s1",
      tantanganId: "t1",
      perangkatId: "hpA",
      rank: 1,
      progres: 3,
      waktu: kini,
    });
    expect(b[0]).toMatchObject({ perangkatId: "hpB", rank: 2 });
    expect(c[0]).toMatchObject({ perangkatId: "hpC", rank: 3 });
  });

  it("HP yang sudah selesai tidak memicu aksi lagi", () => {
    mulaiLompat(3);
    kini = T0 + 1000;
    expect(m.telemetri("s1", "hpA", { langkah: 0, lompatan: 3 })).toHaveLength(1);
    kini = T0 + 2000;
    expect(m.telemetri("s1", "hpA", { langkah: 0, lompatan: 3 })).toEqual([]);
    expect(m.rulesFired("s1")).toBe(1);
  });

  it("rules_fired bertambah satu tiap HP selesai", () => {
    mulaiLompat(3);
    kini = T0 + 1000;
    m.telemetri("s1", "hpA", { langkah: 0, lompatan: 3 });
    m.telemetri("s1", "hpB", { langkah: 0, lompatan: 3 });
    expect(m.rulesFired("s1")).toBe(2);
  });
});

describe("telemetri yang diabaikan dan input rusak", () => {
  it("tanpa tantangan tidak ada aksi", () => {
    expect(m.telemetri("s1", "hp1", { langkah: 5, lompatan: 5 })).toEqual([]);
    mulaiLompat(3);
    m.batal("s1");
    expect(m.telemetri("s1", "hp1", { langkah: 5, lompatan: 5 })).toEqual([]);
  });

  it("telemetri setelah ends_at tidak dihitung, termasuk tepat di ends_at", () => {
    mulaiLompat(3, 10_000);
    kini = T0 + 10_000;
    expect(m.telemetri("s1", "hp1", { langkah: 0, lompatan: 3 })).toEqual([]);
    kini = T0 + 15_000;
    expect(m.telemetri("s1", "hp1", { langkah: 0, lompatan: 3 })).toEqual([]);
    expect(progresDari("hp1")).toBe(0);
  });

  it("jam mundur sebelum titik mulai tidak dihitung", () => {
    mulaiLompat(3);
    kini = T0 - 1;
    expect(m.telemetri("s1", "hp1", { langkah: 0, lompatan: 3 })).toEqual([]);
  });

  it("semua_diam mengabaikan telemetri", () => {
    m.mulai("s1", { id: "d", kind: "semua_diam", target: 5, durasiMs: 60_000, onlineAwal: 0 });
    kini = T0 + 1000;
    expect(m.telemetri("s1", "hp1", { langkah: 100, lompatan: 100 })).toEqual([]);
    expect(m.ringkasan("s1")?.completed).toBe(0);
  });

  it("nilai negatif, NaN, tak hingga dianggap 0", () => {
    mulaiLompat(10);
    kini = T0 + 1000;
    m.telemetri("s1", "hp1", { langkah: 0, lompatan: -5 });
    m.telemetri("s1", "hp1", { langkah: 0, lompatan: Number.NaN });
    m.telemetri("s1", "hp1", { langkah: 0, lompatan: Number.POSITIVE_INFINITY });
    expect(progresDari("hp1")).toBe(0);
  });

  it("nilai pecahan dibulatkan ke bawah", () => {
    mulaiLompat(10);
    kini = T0 + 1000;
    m.telemetri("s1", "hp1", { langkah: 0, lompatan: 2.7 });
    expect(progresDari("hp1")).toBe(2);
  });
});

describe("periksa(): tantangan individu", () => {
  it("sebelum waktu habis tidak ada aksi", () => {
    mulaiLompat(10, 10_000);
    kini = T0 + 9999;
    expect(m.periksa("s1", { online: 5, diam: 0 })).toEqual([]);
  });

  it("waktu habis menghasilkan aksi berakhir: selesai, tanpa success, hasil per HP", () => {
    mulaiLompat(10, 10_000);
    kini = T0 + 1000;
    m.telemetri("s1", "hp1", { langkah: 0, lompatan: 2 });
    kini = T0 + 10_000;
    const aksi = m.periksa("s1", { online: 1, diam: 0 });
    expect(aksi).toHaveLength(1);
    expect(aksi[0]).toMatchObject({
      jenis: "berakhir",
      sesiId: "s1",
      status: "selesai",
      waktu: kini,
      hasil: [{ perangkatId: "hp1", progres: 2, selesaiPada: null, rank: null }],
    });
    expect(aksi[0]).not.toHaveProperty("success");
    expect(m.aktif("s1")).toBeNull();
  });

  it("hasil memuat HP yang selesai dengan waktu dan peringkatnya", () => {
    mulaiLompat(3, 10_000);
    kini = T0 + 1000;
    m.telemetri("s1", "hp1", { langkah: 0, lompatan: 3 });
    kini = T0 + 10_000;
    const aksi = m.periksa("s1", { online: 1, diam: 0 });
    expect(aksi[0]).toMatchObject({
      hasil: [{ perangkatId: "hp1", progres: 3, selesaiPada: T0 + 1000, rank: 1 }],
    });
  });

  it("tanpa tantangan periksa tidak menghasilkan apa-apa", () => {
    expect(m.periksa("s1", { online: 3, diam: 3 })).toEqual([]);
    expect(m.periksa("tidakada", { online: 3, diam: 3 })).toEqual([]);
  });
});

describe("periksa(): semua_diam (K4)", () => {
  const mulaiDiam = (target = 5, durasiMs = 60_000) =>
    m.mulai("s1", { id: "d", kind: "semua_diam", target, durasiMs, onlineAwal: 0 });

  it("berhasil setelah target detik berturut-turut semua diam", () => {
    mulaiDiam(5);
    expect(m.periksa("s1", { online: 10, diam: 10 })).toEqual([]);
    kini = T0 + 4000;
    expect(m.periksa("s1", { online: 10, diam: 10 })).toEqual([]);
    kini = T0 + 5000;
    const aksi = m.periksa("s1", { online: 10, diam: 10 });
    expect(aksi).toHaveLength(1);
    expect(aksi[0]).toMatchObject({ jenis: "berakhir", status: "selesai", success: true, waktu: kini });
    expect(m.rulesFired("s1")).toBe(1);
    expect(m.aktif("s1")).toBeNull();
  });

  it("terputus di tengah: hitung ulang dari awal", () => {
    mulaiDiam(5);
    m.periksa("s1", { online: 10, diam: 10 }); // T0
    kini = T0 + 3000;
    expect(m.periksa("s1", { online: 10, diam: 5 })).toEqual([]); // putus
    kini = T0 + 4000;
    m.periksa("s1", { online: 10, diam: 10 }); // hitung ulang dari sini
    kini = T0 + 8000;
    expect(m.periksa("s1", { online: 10, diam: 10 })).toEqual([]); // baru 4 dtk
    kini = T0 + 9000;
    const aksi = m.periksa("s1", { online: 10, diam: 10 });
    expect(aksi[0]).toMatchObject({ success: true });
  });

  it("0 HP online tidak pernah berhasil; waktu habis berarti gagal", () => {
    mulaiDiam(5, 10_000);
    for (let d = 0; d < 10; d++) {
      kini = T0 + d * 1000;
      expect(m.periksa("s1", { online: 0, diam: 0 })).toEqual([]);
    }
    kini = T0 + 10_000;
    const aksi = m.periksa("s1", { online: 0, diam: 0 });
    expect(aksi[0]).toMatchObject({ jenis: "berakhir", status: "selesai", success: false });
  });

  it("tepat 90% diam lolos", () => {
    mulaiDiam(5);
    m.periksa("s1", { online: 10, diam: 9 });
    kini = T0 + 5000;
    const aksi = m.periksa("s1", { online: 10, diam: 9 });
    expect(aksi[0]).toMatchObject({ success: true });
  });

  it("di bawah 90% tidak lolos", () => {
    mulaiDiam(5, 20_000);
    m.periksa("s1", { online: 10, diam: 8 });
    kini = T0 + 5000;
    expect(m.periksa("s1", { online: 10, diam: 8 })).toEqual([]);
    kini = T0 + 20_000;
    const aksi = m.periksa("s1", { online: 10, diam: 8 });
    expect(aksi[0]).toMatchObject({ status: "selesai", success: false });
  });

  it("waktu habis sebelum cukup lama diam menghasilkan success false", () => {
    mulaiDiam(20, 10_000);
    m.periksa("s1", { online: 4, diam: 4 });
    kini = T0 + 10_000;
    const aksi = m.periksa("s1", { online: 4, diam: 4 });
    expect(aksi[0]).toMatchObject({ jenis: "berakhir", status: "selesai", success: false });
  });
});

describe("satu tantangan per sesi (K5, K7)", () => {
  it("mulai kedua saat masih berjalan ditolak", () => {
    expect(mulaiLompat(3).ok).toBe(true);
    expect(mulaiLompat(5, 1000, "s1", "t2")).toEqual({ ok: false, alasan: "tantangan_berjalan" });
    expect(m.aktif("s1")?.id).toBe("t1");
  });

  it("mulai mengembalikan tantangan dengan mulaiPada dan endsAt", () => {
    const h = mulaiLompat(3, 5000);
    expect(h).toEqual({
      ok: true,
      tantangan: { id: "t1", kind: "lompat_n", target: 3, mulaiPada: T0, endsAt: T0 + 5000, onlineAwal: 0 },
    });
  });

  it("setelah berakhir boleh mulai lagi dan progres mulai dari 0", () => {
    mulaiLompat(10, 10_000);
    kini = T0 + 1000;
    m.telemetri("s1", "hp1", { langkah: 0, lompatan: 3 });
    expect(progresDari("hp1")).toBe(3);
    kini = T0 + 10_000;
    m.periksa("s1", { online: 1, diam: 0 });

    expect(mulaiLompat(10, 10_000, "s1", "t2").ok).toBe(true);
    expect(progresDari("hp1")).toBe(0);
    kini = T0 + 11_000;
    m.telemetri("s1", "hp1", { langkah: 0, lompatan: 1 });
    expect(progresDari("hp1")).toBe(1);
  });

  it("rules_fired kumulatif sepanjang sesi", () => {
    mulaiLompat(3, 10_000);
    kini = T0 + 1000;
    m.telemetri("s1", "hp1", { langkah: 0, lompatan: 3 }); // 1
    kini = T0 + 10_000;
    m.periksa("s1", { online: 1, diam: 0 }); // 2
    expect(m.rulesFired("s1")).toBe(2);

    mulaiLompat(3, 10_000, "s1", "t2");
    kini = T0 + 11_000;
    const aksi = m.telemetri("s1", "hp1", { langkah: 0, lompatan: 3 }); // 3
    expect(aksi[0]).toMatchObject({ rank: 1, tantanganId: "t2" });
    expect(m.rulesFired("s1")).toBe(3);
  });

  it("sesi berbeda terpisah", () => {
    expect(mulaiLompat(3, 10_000, "s1").ok).toBe(true);
    expect(mulaiLompat(3, 10_000, "s2", "t9").ok).toBe(true);
    kini = T0 + 1000;
    m.telemetri("s1", "hp1", { langkah: 0, lompatan: 3 });
    expect(m.rulesFired("s1")).toBe(1);
    expect(m.rulesFired("s2")).toBe(0);
    expect(m.ringkasan("s2")?.completed).toBe(0);
    expect(m.aktif("s2")?.id).toBe("t9");
    expect(m.rulesFired("tidakada")).toBe(0);
  });
});

describe("leaderboard (K2)", () => {
  const nama = () =>
    new Map([
      ["a", "Ani"],
      ["b", "Budi"],
      ["c", "Citra"],
      ["d", "Dedi"],
      ["e", "Eka"],
      ["f", "Fani"],
      ["g", "Gita"],
    ]);

  function siapkan() {
    mulaiLompat(5);
    kini = T0 + 1000;
    m.telemetri("s1", "a", { langkah: 0, lompatan: 3 });
    m.telemetri("s1", "b", { langkah: 0, lompatan: 2 });
    m.telemetri("s1", "c", { langkah: 0, lompatan: 3 });
    m.telemetri("s1", "d", { langkah: 0, lompatan: 1 });
    kini = T0 + 2000;
    m.telemetri("s1", "e", { langkah: 0, lompatan: 5 }); // selesai pertama
    kini = T0 + 3000;
    m.telemetri("s1", "f", { langkah: 0, lompatan: 5 }); // selesai kedua
    m.telemetri("s1", "g", { langkah: 0, lompatan: 0 }); // progres 0
  }

  it("yang selesai dulu menurut urutan, lalu progres turun, nilai sama peringkat sama", () => {
    siapkan();
    expect(m.leaderboard("s1", nama(), 10)).toEqual([
      { nickname: "Eka", value: 5, rank: 1 },
      { nickname: "Fani", value: 5, rank: 2 },
      { nickname: "Ani", value: 3, rank: 3 },
      { nickname: "Citra", value: 3, rank: 3 },
      { nickname: "Budi", value: 2, rank: 5 },
      { nickname: "Dedi", value: 1, rank: 6 },
    ]);
  });

  it("jumlah entri dibatasi maks", () => {
    siapkan();
    expect(m.leaderboard("s1", nama(), 3)?.map((e) => e.nickname)).toEqual(["Eka", "Fani", "Ani"]);
    expect(m.leaderboard("s1", nama(), 1)?.map((e) => e.nickname)).toEqual(["Eka"]);
    expect(m.leaderboard("s1", nama(), 0)).toEqual([]);
  });

  it("HP tanpa nama (dicabut atau virtual) tidak tampil dan peringkat tidak bercelah", () => {
    siapkan();
    const n = nama();
    n.delete("e"); // yang selesai pertama dikeluarkan
    n.delete("c");
    const lb = m.leaderboard("s1", n, 10);
    expect(lb?.map((e) => [e.nickname, e.rank])).toEqual([
      ["Fani", 1],
      ["Ani", 2],
      ["Budi", 3],
      ["Dedi", 4],
    ]);
  });

  it("progres 0 tidak tampil", () => {
    siapkan();
    expect(m.leaderboard("s1", nama(), 10)?.some((e) => e.nickname === "Gita")).toBe(false);
  });

  it("semua_diam dan tanpa tantangan menghasilkan null", () => {
    expect(m.leaderboard("s1", nama(), 10)).toBeNull();
    m.mulai("s1", { id: "d", kind: "semua_diam", target: 5, durasiMs: 60_000, onlineAwal: 0 });
    expect(m.leaderboard("s1", nama(), 10)).toBeNull();
  });

  it("tantangan baru tanpa telemetri menghasilkan daftar kosong, bukan null", () => {
    mulaiLompat(5);
    expect(m.leaderboard("s1", nama(), 10)).toEqual([]);
  });
});

describe("ringkasan, batal, lupakanPerangkat, selesaiSesi", () => {
  it("ringkasan null tanpa tantangan", () => {
    expect(m.ringkasan("s1")).toBeNull();
  });

  it("ringkasan menghitung HP yang selesai", () => {
    mulaiLompat(3, 10_000);
    kini = T0 + 1000;
    m.telemetri("s1", "a", { langkah: 0, lompatan: 3 });
    m.telemetri("s1", "b", { langkah: 0, lompatan: 3 });
    m.telemetri("s1", "c", { langkah: 0, lompatan: 1 });
    expect(m.ringkasan("s1")).toEqual({
      id: "t1",
      kind: "lompat_n",
      target: 3,
      completed: 2,
      ends_at: T0 + 10_000,
    });
  });

  it("batal mengembalikan status batal tanpa success, lalu tidak ada tantangan aktif", () => {
    mulaiLompat(10);
    kini = T0 + 1000;
    m.telemetri("s1", "hp1", { langkah: 0, lompatan: 2 });
    const hasil = m.batal("s1");
    expect(hasil).toMatchObject({
      status: "batal",
      waktu: kini,
      hasil: [{ perangkatId: "hp1", progres: 2, selesaiPada: null, rank: null }],
    });
    expect(hasil).not.toHaveProperty("success");
    expect(m.aktif("s1")).toBeNull();
    expect(m.batal("s1")).toBeNull();
  });

  it("batal pada sesi tanpa tantangan atau tak dikenal menghasilkan null", () => {
    expect(m.batal("tidakada")).toBeNull();
  });

  it("lupakanPerangkat membuang progres HP itu hanya di sesinya", () => {
    mulaiLompat(3);
    mulaiLompat(3, 600_000, "s2", "t2");
    kini = T0 + 1000;
    m.telemetri("s1", "a", { langkah: 0, lompatan: 3 });
    m.telemetri("s1", "b", { langkah: 0, lompatan: 2 });
    m.telemetri("s2", "a", { langkah: 0, lompatan: 2 });
    m.lupakanPerangkat("s1", "a");
    expect(m.ringkasan("s1")?.completed).toBe(0);
    expect(progresDari("a", "s1")).toBe(0);
    expect(progresDari("a", "s2")).toBe(2);
    expect(progresDari("b", "s1")).toBe(2);
  });

  it("S2: telemetri yang tiba setelah dikeluarkan tidak menghidupkan progres lagi (juga di hasil akhir)", () => {
    mulaiLompat(3);
    kini = T0 + 1000;
    m.telemetri("s1", "a", { langkah: 0, lompatan: 1 });
    m.lupakanPerangkat("s1", "a");
    kini = T0 + 5000;
    expect(m.telemetri("s1", "a", { langkah: 0, lompatan: 3 })).toEqual([]);
    expect(progresDari("a", "s1")).toBe(0);
    expect(m.batal("s1")?.hasil.map((h) => h.perangkatId)).toEqual([]);
    // Tantangan berikutnya di sesi yang sama juga mengabaikannya.
    mulaiLompat(3, 600_000, "s1", "t9");
    kini = T0 + 9000;
    expect(m.telemetri("s1", "a", { langkah: 0, lompatan: 3 })).toEqual([]);
  });

  it("lupakanPerangkat untuk sesi/HP tak dikenal tidak error", () => {
    expect(() => m.lupakanPerangkat("tidakada", "x")).not.toThrow();
  });

  it("R1: jam mundur tidak membuat progres turun atau negatif", () => {
    mulaiLompat(100);
    kini = T0 + 4000;
    m.telemetri("s1", "a", { langkah: 0, lompatan: 9 }); // pesan pertama: titik mulai kini − 2 dtk → 6
    expect(progresDari("a", "s1")).toBe(6);
    kini = T0 + 2500; // jam mundur 1,5 dtk: plafon akan negatif tanpa R1
    m.telemetri("s1", "a", { langkah: 0, lompatan: 5 });
    expect(progresDari("a", "s1")).toBe(6);
  });

  it("R3: plafon sama dengan laju isi ulang ingest K3", () => {
    expect(PLAFON_PER_DETIK.lompat_n).toBe(BATAS_LOMPATAN.isiPerDetik);
    expect(PLAFON_PER_DETIK.langkah_n).toBe(BATAS_LANGKAH.isiPerDetik);
  });

  it("S4: semua_diam gagal bila online turun di bawah setengah jumlah online saat mulai", () => {
    m.mulai("s1", { id: "d", kind: "semua_diam", target: 2, durasiMs: 60_000, onlineAwal: 10 });
    for (let d = 1; d <= 5; d++) {
      kini = T0 + d * 1000;
      expect(m.periksa("s1", { online: 4, diam: 4 })).toEqual([]);
    }
    // 5 dari 10 (tepat setengah) cukup.
    for (let d = 6; d <= 8; d++) {
      kini = T0 + d * 1000;
      const aksi = m.periksa("s1", { online: 5, diam: 5 });
      if (d < 8) expect(aksi).toEqual([]);
      else expect(aksi[0]).toMatchObject({ jenis: "berakhir", success: true });
    }
  });

  it("selesaiSesi membatalkan tantangan, membuang keadaan, dan rules_fired kembali 0", () => {
    mulaiLompat(3);
    kini = T0 + 1000;
    m.telemetri("s1", "a", { langkah: 0, lompatan: 3 });
    expect(m.rulesFired("s1")).toBe(1);
    const hasil = m.selesaiSesi("s1");
    expect(hasil).toMatchObject({ status: "batal" });
    expect(hasil?.hasil).toHaveLength(1);
    expect(m.aktif("s1")).toBeNull();
    expect(m.ringkasan("s1")).toBeNull();
    expect(m.rulesFired("s1")).toBe(0);
    expect(mulaiLompat(3).ok).toBe(true);
  });

  it("selesaiSesi tanpa tantangan atau sesi tak dikenal menghasilkan null", () => {
    expect(m.selesaiSesi("tidakada")).toBeNull();
  });
});
