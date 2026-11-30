import { describe, expect, it } from "vitest";
import { skemaStatistik } from "./statistik.js";

const lolos = (x: unknown) => skemaStatistik.safeParse(x).success;

/** Contoh persis dari docs/skema-pesan.md §5. */
const CONTOH = {
  v: 1,
  ts: 1764480001000,
  online: { hp: 38, virtual: 500 },
  activities: { diam: 21, jalan: 12, lari: 3, lompat: 2, tidak_diketahui: 0 },
  total_steps: 1840,
  total_jumps: 57,
  challenge: { id: "h3m1x8", kind: "lompat_n", target: 10, completed: 7, ends_at: 1764480060000 },
  leaderboard: [{ nickname: "Rina", value: 10, rank: 1 }],
};

const ubah = (p: Record<string, unknown>) => ({ ...CONTOH, ...p });
const entri = (nickname: string, rank = 1) => ({ nickname, value: 1, rank });
const dgnNama = (nickname: unknown) => ubah({ leaderboard: [{ nickname, value: 1, rank: 1 }] });

describe("skema statistik", () => {
  it("menerima contoh dari dokumen", () => {
    expect(lolos(CONTOH)).toBe(true);
  });

  it("menerima challenge null (tidak ada tantangan)", () => {
    expect(lolos(ubah({ challenge: null }))).toBe(true);
  });

  it("menolak jika challenge hilang (harus eksplisit null)", () => {
    const { challenge: _c, ...tanpa } = CONTOH;
    expect(lolos(tanpa)).toBe(false);
  });

  it("menerima leaderboard kosong", () => {
    expect(lolos(ubah({ leaderboard: [] }))).toBe(true);
  });

  describe("field asing", () => {
    it("ditolak di tingkat atas", () => {
      expect(lolos(ubah({ extra: 1 }))).toBe(false);
    });
    it("ditolak di online", () => {
      expect(lolos(ubah({ online: { hp: 1, virtual: 1, extra: 1 } }))).toBe(false);
    });
    it("ditolak di activities", () => {
      expect(lolos(ubah({ activities: { ...CONTOH.activities, terbang: 1 } }))).toBe(false);
    });
    it("ditolak di challenge", () => {
      expect(lolos(ubah({ challenge: { ...CONTOH.challenge, extra: 1 } }))).toBe(false);
    });
    it("ditolak di entri leaderboard", () => {
      expect(lolos(ubah({ leaderboard: [{ nickname: "Rina", value: 1, rank: 1, extra: 1 }] }))).toBe(false);
    });
  });

  describe("batas nilai", () => {
    it("leaderboard 5 entri diterima, 6 entri ditolak", () => {
      const lima = [1, 2, 3, 4, 5].map((r) => entri("Rina", r));
      expect(lolos(ubah({ leaderboard: lima }))).toBe(true);
      expect(lolos(ubah({ leaderboard: [...lima, entri("Budi", 6)] }))).toBe(false);
    });

    it("rank 1 diterima, 0 ditolak", () => {
      expect(lolos(ubah({ leaderboard: [entri("Rina", 1)] }))).toBe(true);
      expect(lolos(ubah({ leaderboard: [entri("Rina", 0)] }))).toBe(false);
    });

    it("hitungan 0 diterima, -1 ditolak", () => {
      expect(lolos(ubah({ total_steps: 0, total_jumps: 0 }))).toBe(true);
      expect(lolos(ubah({ total_steps: -1 }))).toBe(false);
      expect(lolos(ubah({ total_jumps: -1 }))).toBe(false);
      expect(lolos(ubah({ online: { hp: -1, virtual: 0 } }))).toBe(false);
      expect(lolos(ubah({ activities: { ...CONTOH.activities, diam: -1 } }))).toBe(false);
    });

    it("target tantangan 1 dan 200 diterima, 0 dan 201 ditolak", () => {
      const c = (target: number) => ubah({ challenge: { ...CONTOH.challenge, target } });
      expect(lolos(c(1))).toBe(true);
      expect(lolos(c(200))).toBe(true);
      expect(lolos(c(0))).toBe(false);
      expect(lolos(c(201))).toBe(false);
    });
  });

  describe("nama panggilan", () => {
    it("menerima Rina, Ñoño, Budi_2", () => {
      for (const n of ["Rina", "Ñoño", "Budi_2"]) expect(lolos(dgnNama(n)), n).toBe(true);
    });

    it("menerima huruf non-Latin dan spasi di tengah", () => {
      for (const n of ["Rina Putri", "a.b-c_d"]) expect(lolos(dgnNama(n)), n).toBe(true);
      // Sejak review keamanan 2.3: hanya aksara Latin (mencegah nama kembar yang tampak sama).
      for (const n of ["李小龙", "Андрей"]) expect(lolos(dgnNama(n)), n).toBe(false);
    });

    it("panjang 2 dan 20 diterima; 1 dan 21 ditolak", () => {
      expect(lolos(dgnNama("ab"))).toBe(true);
      expect(lolos(dgnNama("a".repeat(20)))).toBe(true);
      expect(lolos(dgnNama("R"))).toBe(false);
      expect(lolos(dgnNama("a".repeat(21)))).toBe(false);
    });

    it("menolak nama diawali atau diakhiri spasi", () => {
      expect(lolos(dgnNama(" Rina"))).toBe(false);
      expect(lolos(dgnNama("Rina "))).toBe(false);
      expect(lolos(dgnNama("  "))).toBe(false);
    });

    it("menolak karakter berbahaya", () => {
      for (const n of ["<script>", "Rina<b>", "a'b", 'a"b', "a;b", "a/b", "Rina\nBudi", "Rina😀"]) {
        expect(lolos(dgnNama(n)), JSON.stringify(n)).toBe(false);
      }
    });

    it("huruf lebar diterima dan hasil parse-nya menjadi huruf biasa", () => {
      const hasil = skemaStatistik.parse(dgnNama("Ｂｕｄｉ"));
      expect(hasil.leaderboard[0]?.nickname).toBe("Budi");
    });

    it("menolak huruf Sirilik yang menyamar sebagai huruf Latin", () => {
      expect(lolos(dgnNama("Вudi"))).toBe(false);
      expect(lolos(dgnNama("Rinaα"))).toBe(false);
    });

    it("menolak angka Arab-Indic dan deret 5 angka atau lebih", () => {
      expect(lolos(dgnNama("Rina٣"))).toBe(false);
      expect(lolos(dgnNama("Rina12345"))).toBe(false);
      expect(lolos(dgnNama("Rina2024"))).toBe(true);
    });

    it("menolak nama kosong, null, dan bukan string", () => {
      expect(lolos(dgnNama(""))).toBe(false);
      expect(lolos(dgnNama(null))).toBe(false);
      expect(lolos(dgnNama(123))).toBe(false);
    });
  });

  describe("tipe salah", () => {
    it("menolak angka sebagai string", () => {
      expect(lolos(ubah({ total_steps: "1840" }))).toBe(false);
      expect(lolos(ubah({ online: { hp: "38", virtual: 500 } }))).toBe(false);
    });

    it("menolak pecahan untuk field bilangan bulat", () => {
      expect(lolos(ubah({ total_steps: 1.5 }))).toBe(false);
      expect(lolos(ubah({ online: { hp: 1.5, virtual: 0 } }))).toBe(false);
      expect(lolos(ubah({ leaderboard: [{ nickname: "Rina", value: 1.5, rank: 1 }] }))).toBe(false);
    });

    it("menolak NaN dan Infinity", () => {
      expect(lolos(ubah({ total_steps: Number.NaN }))).toBe(false);
      expect(lolos(ubah({ total_jumps: Number.POSITIVE_INFINITY }))).toBe(false);
      expect(lolos(ubah({ ts: Number.NaN }))).toBe(false);
      expect(lolos(ubah({ online: { hp: Number.POSITIVE_INFINITY, virtual: 0 } }))).toBe(false);
    });

    it("menolak null pada field yang tidak nullable", () => {
      expect(lolos(ubah({ total_steps: null }))).toBe(false);
      expect(lolos(ubah({ online: null }))).toBe(false);
      expect(lolos(ubah({ activities: null }))).toBe(false);
      expect(lolos(ubah({ leaderboard: null }))).toBe(false);
    });

    it("menolak v selain 1", () => {
      expect(lolos(ubah({ v: 2 }))).toBe(false);
    });

    it("menolak kind tantangan tidak dikenal", () => {
      expect(lolos(ubah({ challenge: { ...CONTOH.challenge, kind: "salto" } }))).toBe(false);
    });

    it("menolak field wajib di activities yang hilang", () => {
      const { tidak_diketahui: _t, ...kurang } = CONTOH.activities;
      expect(lolos(ubah({ activities: kurang }))).toBe(false);
    });

    it("menolak masukan yang bukan objek", () => {
      for (const x of [null, undefined, "x", 1, []]) expect(lolos(x)).toBe(false);
    });
  });
});
