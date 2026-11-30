import { describe, expect, it } from "vitest";
import { skemaSiaran } from "./siaran.js";

const lolos = (x: unknown) => skemaSiaran.safeParse(x).success;

/** Contoh persis dari docs/skema-pesan.md §4. */
const MULAI = {
  v: 1,
  ts: 1764480000000,
  type: "tantangan_mulai",
  challenge: { id: "h3m1x8", kind: "lompat_n", target: 10, ends_at: 1764480060000 },
};
const SELESAI = { v: 1, ts: 1764480060000, type: "tantangan_selesai", challenge_id: "h3m1x8" };
const UMUM = { v: 1, ts: 1764480000000, type: "pengumuman", text: "Istirahat 5 menit" };
const BERAKHIR = { v: 1, ts: 1764480000000, type: "sesi_berakhir" };

const tantangan = (p: Record<string, unknown>) => ({ ...MULAI, challenge: { ...MULAI.challenge, ...p } });

describe("skema siaran", () => {
  describe("contoh valid", () => {
    it("menerima tantangan_mulai dari dokumen", () => expect(lolos(MULAI)).toBe(true));
    it("menerima tantangan_selesai tanpa success", () => expect(lolos(SELESAI)).toBe(true));
    it("menerima tantangan_selesai dengan success true", () => {
      expect(lolos({ ...SELESAI, success: true })).toBe(true);
    });
    it("menerima tantangan_selesai dengan success false", () => {
      expect(lolos({ ...SELESAI, success: false })).toBe(true);
    });
    it("menerima pengumuman", () => expect(lolos(UMUM)).toBe(true));
    it("menerima sesi_berakhir", () => expect(lolos(BERAKHIR)).toBe(true));
    it("menerima semua jenis tantangan", () => {
      for (const kind of ["lompat_n", "langkah_n", "semua_diam"]) {
        expect(lolos(tantangan({ kind })), kind).toBe(true);
      }
    });
  });

  describe("field asing", () => {
    it("ditolak pada semua jenis siaran", () => {
      for (const s of [MULAI, SELESAI, UMUM, BERAKHIR]) {
        expect(lolos({ ...s, extra: 1 }), s.type).toBe(false);
      }
    });

    it("ditolak di dalam objek challenge", () => {
      expect(lolos(tantangan({ extra: 1 }))).toBe(false);
    });
  });

  describe("batas nilai", () => {
    it("target tantangan 1 dan 200 diterima, 0 dan 201 ditolak", () => {
      expect(lolos(tantangan({ target: 1 }))).toBe(true);
      expect(lolos(tantangan({ target: 200 }))).toBe(true);
      expect(lolos(tantangan({ target: 0 }))).toBe(false);
      expect(lolos(tantangan({ target: 201 }))).toBe(false);
    });

    it("pengumuman 120 karakter diterima, 121 ditolak", () => {
      expect(lolos({ ...UMUM, text: "a".repeat(120) })).toBe(true);
      expect(lolos({ ...UMUM, text: "a".repeat(121) })).toBe(false);
    });

    it("pengumuman berisi karakter tersembunyi ditolak, emoji tunggal diterima", () => {
      for (const t of ["​", "a‮b", "a\nb", "a\tb", "a\u0000b"]) {
        expect(lolos({ ...UMUM, text: t }), JSON.stringify(t)).toBe(false);
      }
      expect(lolos({ ...UMUM, text: "Mantap 👍" })).toBe(true);
      expect(lolos({ ...UMUM, text: "Café José" })).toBe(true);
    });

    it("pengumuman kosong atau hanya spasi ditolak", () => {
      expect(lolos({ ...UMUM, text: "" })).toBe(false);
      expect(lolos({ ...UMUM, text: "    " })).toBe(false);
    });

    it("id tantangan 6 dan 16 karakter diterima, 5 dan 17 ditolak", () => {
      expect(lolos(tantangan({ id: "abcdef" }))).toBe(true);
      expect(lolos(tantangan({ id: "a".repeat(16) }))).toBe(true);
      expect(lolos(tantangan({ id: "abcde" }))).toBe(false);
      expect(lolos(tantangan({ id: "a".repeat(17) }))).toBe(false);
      expect(lolos(tantangan({ id: "ABCDEF" }))).toBe(false);
    });
  });

  describe("tipe salah", () => {
    it("menolak v selain 1", () => {
      expect(lolos({ ...UMUM, v: 2 })).toBe(false);
    });

    it("menolak type tidak dikenal", () => {
      expect(lolos({ ...UMUM, type: "ledakan" })).toBe(false);
    });

    it("menolak kind tidak dikenal", () => {
      expect(lolos(tantangan({ kind: "salto" }))).toBe(false);
    });

    it("menolak target bertipe salah", () => {
      expect(lolos(tantangan({ target: "10" }))).toBe(false);
      expect(lolos(tantangan({ target: 10.5 }))).toBe(false);
      expect(lolos(tantangan({ target: Number.NaN }))).toBe(false);
      expect(lolos(tantangan({ target: Number.POSITIVE_INFINITY }))).toBe(false);
      expect(lolos(tantangan({ target: null }))).toBe(false);
    });

    it("menolak ts bertipe salah", () => {
      expect(lolos({ ...UMUM, ts: "1" })).toBe(false);
      expect(lolos({ ...UMUM, ts: 1.5 })).toBe(false);
      expect(lolos({ ...UMUM, ts: Number.NaN })).toBe(false);
      expect(lolos(tantangan({ ends_at: Number.POSITIVE_INFINITY }))).toBe(false);
      expect(lolos(tantangan({ ends_at: null }))).toBe(false);
    });

    it("menolak success yang bukan boolean", () => {
      expect(lolos({ ...SELESAI, success: "true" })).toBe(false);
      expect(lolos({ ...SELESAI, success: 1 })).toBe(false);
      expect(lolos({ ...SELESAI, success: null })).toBe(false);
    });

    it("menolak tantangan_mulai tanpa challenge atau dengan challenge null", () => {
      const { challenge: _c, ...tanpa } = MULAI;
      expect(lolos(tanpa)).toBe(false);
      expect(lolos({ ...MULAI, challenge: null })).toBe(false);
    });

    it("menolak tantangan_selesai tanpa challenge_id", () => {
      const { challenge_id: _c, ...tanpa } = SELESAI;
      expect(lolos(tanpa)).toBe(false);
    });

    it("menolak pengumuman tanpa text", () => {
      const { text: _t, ...tanpa } = UMUM;
      expect(lolos(tanpa)).toBe(false);
    });

    it("menolak masukan yang bukan objek", () => {
      for (const x of [null, undefined, "x", 1, []]) expect(lolos(x)).toBe(false);
    });
  });
});
