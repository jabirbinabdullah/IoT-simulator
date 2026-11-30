import { describe, expect, it } from "vitest";
import { skemaMetrik } from "./metrik.js";

const lolos = (x: unknown) => skemaMetrik.safeParse(x).success;

/** Contoh persis dari docs/skema-pesan.md §6. */
const CONTOH = {
  v: 1,
  ts: 1764480001000,
  l1: { devices: 538, samples_per_s: 27400, bytes_raw_per_s: 1315000 },
  l2: {
    msgs_in_per_s: 269,
    bytes_in_per_s: 67000,
    msgs_out_per_s: 540,
    rejected: { acl: 0, schema: 2, rate: 0 },
    loss_pct: 0.4,
    late: 3,
  },
  l3: { proc_ms_p50: 0.3, db_rows_per_s: 269, rules_fired: 1 },
  l4: { subscribers: 540, latency_ms_p50: 180, latency_ms_p95: 420 },
};

type Bagian = "l1" | "l2" | "l3" | "l4";
const ubahBagian = (b: Bagian, p: Record<string, unknown>) => ({ ...CONTOH, [b]: { ...CONTOH[b], ...p } });

describe("skema metrik", () => {
  it("menerima contoh dari dokumen", () => {
    expect(lolos(CONTOH)).toBe(true);
  });

  describe("field asing", () => {
    it("ditolak di tingkat atas", () => {
      expect(lolos({ ...CONTOH, extra: 1 })).toBe(false);
    });
    for (const b of ["l1", "l2", "l3", "l4"] as const) {
      it(`ditolak di ${b}`, () => {
        expect(lolos(ubahBagian(b, { extra: 1 }))).toBe(false);
      });
    }
    it("ditolak di l2.rejected", () => {
      expect(lolos(ubahBagian("l2", { rejected: { acl: 0, schema: 0, rate: 0, extra: 1 } }))).toBe(false);
    });
  });

  describe("batas nilai", () => {
    it("loss_pct 0 dan 100 diterima", () => {
      expect(lolos(ubahBagian("l2", { loss_pct: 0 }))).toBe(true);
      expect(lolos(ubahBagian("l2", { loss_pct: 100 }))).toBe(true);
    });

    it("loss_pct 100.1 dan -0.1 ditolak", () => {
      expect(lolos(ubahBagian("l2", { loss_pct: 100.1 }))).toBe(false);
      expect(lolos(ubahBagian("l2", { loss_pct: -0.1 }))).toBe(false);
    });

    it("semua nilai nol diterima", () => {
      const nol = {
        v: 1,
        ts: 0,
        l1: { devices: 0, samples_per_s: 0, bytes_raw_per_s: 0 },
        l2: {
          msgs_in_per_s: 0,
          bytes_in_per_s: 0,
          msgs_out_per_s: 0,
          rejected: { acl: 0, schema: 0, rate: 0 },
          loss_pct: 0,
          late: 0,
        },
        l3: { proc_ms_p50: 0, db_rows_per_s: 0, rules_fired: 0 },
        l4: { subscribers: 0, latency_ms_p50: 0, latency_ms_p95: 0 },
      };
      expect(lolos(nol)).toBe(true);
    });

    it("nilai negatif ditolak", () => {
      expect(lolos(ubahBagian("l1", { devices: -1 }))).toBe(false);
      expect(lolos(ubahBagian("l1", { samples_per_s: -0.1 }))).toBe(false);
      expect(lolos(ubahBagian("l2", { msgs_in_per_s: -1 }))).toBe(false);
      expect(lolos(ubahBagian("l2", { late: -1 }))).toBe(false);
      expect(lolos(ubahBagian("l2", { rejected: { acl: -1, schema: 0, rate: 0 } }))).toBe(false);
      expect(lolos(ubahBagian("l3", { proc_ms_p50: -0.1 }))).toBe(false);
      expect(lolos(ubahBagian("l4", { latency_ms_p50: -1 }))).toBe(false);
    });
  });

  describe("latensi null", () => {
    it("latency_ms_p50 dan p95 boleh null", () => {
      expect(lolos(ubahBagian("l4", { latency_ms_p50: null, latency_ms_p95: null }))).toBe(true);
      expect(lolos(ubahBagian("l4", { latency_ms_p50: null }))).toBe(true);
      expect(lolos(ubahBagian("l4", { latency_ms_p95: null }))).toBe(true);
    });

    it("latensi tidak boleh hilang (harus angka atau null)", () => {
      expect(lolos(ubahBagian("l4", { latency_ms_p50: undefined }))).toBe(false);
    });
  });

  describe("tipe salah", () => {
    it("menolak angka sebagai string", () => {
      expect(lolos(ubahBagian("l1", { devices: "538" }))).toBe(false);
      expect(lolos(ubahBagian("l2", { loss_pct: "0.4" }))).toBe(false);
    });

    it("menolak pecahan untuk field bilangan bulat", () => {
      expect(lolos(ubahBagian("l1", { devices: 1.5 }))).toBe(false);
      expect(lolos(ubahBagian("l2", { late: 0.5 }))).toBe(false);
      expect(lolos(ubahBagian("l3", { rules_fired: 0.5 }))).toBe(false);
      expect(lolos(ubahBagian("l4", { subscribers: 2.5 }))).toBe(false);
    });

    it("menerima pecahan untuk field laju (positif)", () => {
      expect(lolos(ubahBagian("l1", { samples_per_s: 27400.5 }))).toBe(true);
      expect(lolos(ubahBagian("l3", { proc_ms_p50: 0.25 }))).toBe(true);
    });

    it("menolak NaN dan Infinity", () => {
      expect(lolos(ubahBagian("l1", { samples_per_s: Number.NaN }))).toBe(false);
      expect(lolos(ubahBagian("l1", { bytes_raw_per_s: Number.POSITIVE_INFINITY }))).toBe(false);
      expect(lolos(ubahBagian("l2", { loss_pct: Number.NaN }))).toBe(false);
      expect(lolos(ubahBagian("l2", { loss_pct: Number.POSITIVE_INFINITY }))).toBe(false);
      expect(lolos(ubahBagian("l3", { proc_ms_p50: Number.NaN }))).toBe(false);
      expect(lolos(ubahBagian("l4", { latency_ms_p95: Number.POSITIVE_INFINITY }))).toBe(false);
      expect(lolos(ubahBagian("l4", { latency_ms_p50: Number.NaN }))).toBe(false);
      expect(lolos({ ...CONTOH, ts: Number.NaN })).toBe(false);
    });

    it("menolak null pada field yang tidak nullable", () => {
      expect(lolos(ubahBagian("l1", { devices: null }))).toBe(false);
      expect(lolos(ubahBagian("l2", { loss_pct: null }))).toBe(false);
      expect(lolos(ubahBagian("l3", { proc_ms_p50: null }))).toBe(false);
      expect(lolos(ubahBagian("l4", { subscribers: null }))).toBe(false);
      expect(lolos({ ...CONTOH, l1: null })).toBe(false);
    });

    it("menolak v selain 1", () => {
      expect(lolos({ ...CONTOH, v: 2 })).toBe(false);
    });

    it("menolak bagian lapisan yang hilang", () => {
      for (const b of ["l1", "l2", "l3", "l4"] as const) {
        const salinan: Record<string, unknown> = { ...CONTOH };
        delete salinan[b];
        expect(lolos(salinan), b).toBe(false);
      }
    });

    it("menolak masukan yang bukan objek", () => {
      for (const x of [null, undefined, "x", 1, []]) expect(lolos(x)).toBe(false);
    });
  });
});
