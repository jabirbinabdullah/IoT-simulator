import { describe, expect, it } from "vitest";
import { JENIS_TOPIK_PERANGKAT, JENIS_TOPIK_SESI } from "../topik.js";
import { SKEMA_PER_TOPIK, skemaUntukJenis } from "./index.js";

/** Contoh valid dari docs/skema-pesan.md untuk tiap jenis topik. */
const CONTOH = {
  telemetri: {
    v: 1, seq: 128, ts: 1764480000000, window_ms: 2000, n: 104, activity: "jalan", confidence: 0.82,
    steps: 4, jumps: 0, mag_mean: 10.41, mag_std: 1.93, dom_freq_hz: 1.84, peak_g: 1.42, min_g: 0.71,
    battery: 0.71, bytes_raw: 4992,
  },
  status: { v: 1, state: "online", ts: 1764480000000 },
  perintah: { v: 1, id: "c7f2k9", ts: 1764480000000, type: "getar", pattern: [200, 100, 200] },
  siaran: {
    v: 1, ts: 1764480000000, type: "tantangan_mulai",
    challenge: { id: "h3m1x8", kind: "lompat_n", target: 10, ends_at: 1764480060000 },
  },
  statistik: {
    v: 1, ts: 1764480001000,
    online: { hp: 38, virtual: 500 },
    activities: { diam: 21, jalan: 12, lari: 3, lompat: 2, tidak_diketahui: 0 },
    total_steps: 1840, total_jumps: 57,
    challenge: { id: "h3m1x8", kind: "lompat_n", target: 10, completed: 7, ends_at: 1764480060000 },
    leaderboard: [{ nickname: "Rina", value: 10, rank: 1 }],
  },
  metrik: {
    v: 1, ts: 1764480001000,
    l1: { devices: 538, samples_per_s: 27400, bytes_raw_per_s: 1315000 },
    l2: {
      msgs_in_per_s: 269, bytes_in_per_s: 67000, msgs_out_per_s: 540,
      rejected: { acl: 0, schema: 2, rate: 0 }, loss_pct: 0.4, late: 3,
    },
    l3: { proc_ms_p50: 0.3, db_rows_per_s: 269, rules_fired: 1 },
    l4: { subscribers: 540, latency_ms_p50: 180, latency_ms_p95: 420 },
  },
} as const;

const SEMUA_JENIS = [...JENIS_TOPIK_PERANGKAT, ...JENIS_TOPIK_SESI];

describe("SKEMA_PER_TOPIK", () => {
  it("punya kunci untuk setiap jenis topik, tidak kurang tidak lebih", () => {
    expect(Object.keys(SKEMA_PER_TOPIK).sort()).toEqual([...SEMUA_JENIS].sort());
  });

  for (const jenis of SEMUA_JENIS) {
    it(`skema ${jenis} menerima contoh yang sesuai`, () => {
      const hasil = SKEMA_PER_TOPIK[jenis].safeParse(CONTOH[jenis]);
      expect(hasil.success).toBe(true);
    });

    it(`skema ${jenis} menolak objek kosong dan field asing`, () => {
      expect(SKEMA_PER_TOPIK[jenis].safeParse({}).success).toBe(false);
      expect(SKEMA_PER_TOPIK[jenis].safeParse({ ...CONTOH[jenis], extra: 1 }).success).toBe(false);
    });

    it(`skema ${jenis} menolak v = 2`, () => {
      expect(SKEMA_PER_TOPIK[jenis].safeParse({ ...CONTOH[jenis], v: 2 }).success).toBe(false);
    });
  }

  it("contoh satu jenis ditolak oleh skema jenis lain", () => {
    for (const a of SEMUA_JENIS) {
      for (const b of SEMUA_JENIS) {
        if (a === b) continue;
        expect(SKEMA_PER_TOPIK[b].safeParse(CONTOH[a]).success, `${a} di skema ${b}`).toBe(false);
      }
    }
  });
});

describe("SKEMA_PER_TOPIK dan skemaUntukJenis (review 2.9)", () => {
  it("SKEMA_PER_TOPIK dibekukan dan tidak bisa diubah", () => {
    expect(Object.isFrozen(SKEMA_PER_TOPIK)).toBe(true);
    expect(() => {
      (SKEMA_PER_TOPIK as any).telemetri = null;
    }).toThrow();
    expect(SKEMA_PER_TOPIK.telemetri).toBeDefined();
  });

  it("skemaUntukJenis mengembalikan skema yang sama untuk 6 jenis sah", () => {
    expect(SEMUA_JENIS).toHaveLength(6);
    for (const j of SEMUA_JENIS) expect(skemaUntukJenis(j)).toBe(SKEMA_PER_TOPIK[j]);
  });

  it.each(["constructor", "__proto__", "toString", "hasOwnProperty", "", "TELEMETRI", "#"])(
    "skemaUntukJenis mengembalikan undefined untuk %j",
    (j) => {
      expect(skemaUntukJenis(j)).toBeUndefined();
    },
  );
});
