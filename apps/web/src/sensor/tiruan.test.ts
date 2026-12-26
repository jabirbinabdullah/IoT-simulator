import { PipelineEdge, type Sampel } from "@iot/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { aktivitasTiruan, sumberTiruan } from "./tiruan.js";

beforeEach(() => vi.useFakeTimers({ now: 1_800_000_000_000 }));
afterEach(() => vi.useRealTimers());

describe("aktivitasTiruan", () => {
  it.each([
    ["?tiruan=jalan", "jalan"],
    ["?a=1&tiruan=lompat", "lompat"],
    ["?tiruan=terbang", null],
    ["", null],
  ])("%j → %s", (alamat, hasil) => expect(aktivitasTiruan(alamat)).toBe(hasil));
});

describe("sumberTiruan", () => {
  // 25 detik: melewati sambungan putaran sinyal 10 detik dua kali.
  it.each(["diam", "jalan", "lari", "lompat"] as const)("%s terbaca sama oleh pipeline, terus-menerus", async (aktivitas) => {
    const sampel: Sampel[] = [];
    const berhenti = sumberTiruan(aktivitas).mulai((s) => sampel.push(s));
    await vi.advanceTimersByTimeAsync(25_000);
    berhenti();
    const pipa = new PipelineEdge();
    const hasil = sampel.map((s) => pipa.tambah(s)).filter((h) => h !== null);
    expect(pipa.dibuang).toBe(0);
    expect(hasil).toHaveLength(12);
    expect(hasil.map((h) => h.telemetri.activity)).toEqual(Array(12).fill(aktivitas));
    expect(sampel.at(-1)!.t).toBeLessThanOrEqual(Date.now());
    expect(Date.now() - sampel.at(-1)!.t).toBeLessThan(100);
  });

  it("berhenti: tidak ada sampel maupun pewaktu lagi", async () => {
    const sampel: Sampel[] = [];
    sumberTiruan("diam").mulai((s) => sampel.push(s))();
    await vi.advanceTimersByTimeAsync(1000);
    expect(sampel).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });
});
