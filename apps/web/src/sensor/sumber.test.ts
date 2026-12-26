import type { Sampel } from "@iot/shared";
import { describe, expect, it } from "vitest";
import { sumberGerak } from "./sumber.js";

type Sumbu = { x: number | null; y: number | null; z: number | null } | null;

/** Event devicemotion buatan: Node tidak punya DeviceMotionEvent. */
function gerak(timeStamp: number, sumbu: Sumbu): Event {
  const e = new Event("devicemotion");
  Object.defineProperty(e, "timeStamp", { value: timeStamp });
  Object.defineProperty(e, "accelerationIncludingGravity", { value: sumbu });
  return e;
}

function siapkan() {
  const target = new EventTarget();
  const jam = { epoch: 1_800_000_000_000, halaman: 5_000 };
  const sampel: Sampel[] = [];
  const sumber = sumberGerak(target, { epoch: () => jam.epoch, halaman: () => jam.halaman });
  const mulai = () => sumber.mulai((s) => sampel.push(s));
  return { target, jam, sampel, mulai };
}

const DIAM = { x: 0, y: 0, z: 9.81 };

describe("sumberGerak", () => {
  it("meneruskan percepatan dengan waktu jam HP dari event.timeStamp", () => {
    const { target, sampel, mulai } = siapkan();
    mulai();
    target.dispatchEvent(gerak(5_020, { x: 1, y: -2, z: 9 }));
    target.dispatchEvent(gerak(5_040, DIAM));
    expect(sampel).toEqual([
      { t: 1_800_000_000_020, x: 1, y: -2, z: 9 },
      { t: 1_800_000_000_040, ...DIAM },
    ]);
  });

  it.each<[string, Sumbu]>([
    ["tanpa accelerationIncludingGravity", null],
    ["semua sumbu null (laptop)", { x: null, y: null, z: null }],
    ["satu sumbu null", { x: 0, y: null, z: 9.81 }],
    ["sumbu bukan angka terhingga", { x: 0, y: 0, z: Number.NaN }],
  ])("membuang sampel %s", (_nama, sumbu) => {
    const { target, sampel, mulai } = siapkan();
    mulai();
    target.dispatchEvent(gerak(5_020, sumbu));
    expect(sampel).toEqual([]);
  });

  // Jam halaman bisa berhenti selagi HP tidur, jam HP tidak.
  it("menghitung ulang titik awal tiap kali mulai lagi", () => {
    const { target, jam, sampel, mulai } = siapkan();
    const berhenti = mulai();
    berhenti();
    jam.epoch += 60_000;
    jam.halaman += 1_000;
    mulai();
    target.dispatchEvent(gerak(6_020, DIAM));
    expect(sampel.map((s) => s.t)).toEqual([1_800_000_060_020]);
  });

  it("titik awal tetap selama berjalan, supaya waktu antar sampel tidak bergoyang", () => {
    const { target, jam, sampel, mulai } = siapkan();
    mulai();
    jam.epoch += 500;
    target.dispatchEvent(gerak(5_020, DIAM));
    expect(sampel.map((s) => s.t)).toEqual([1_800_000_000_020]);
  });

  it("sesudah berhenti tidak ada sampel lagi", () => {
    const { target, sampel, mulai } = siapkan();
    mulai()();
    target.dispatchEvent(gerak(5_020, DIAM));
    expect(sampel).toEqual([]);
  });
});
