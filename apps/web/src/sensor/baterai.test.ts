import { describe, expect, it } from "vitest";
import { pembacaBaterai } from "./baterai.js";

const sebentar = () => new Promise((s) => setTimeout(s, 0));

describe("pembacaBaterai", () => {
  it("null sampai peramban menjawab, lalu selalu level terakhir", async () => {
    const baterai = { level: 0.8 };
    const nav = {
      getBattery() {
        // Dipanggil sebagai metode navigator, kalau tidak peramban menolak.
        expect(this).toBe(nav);
        return Promise.resolve(baterai);
      },
    };
    const baca = pembacaBaterai(nav);
    expect(baca()).toBeNull();
    await sebentar();
    expect(baca()).toBe(0.8);
    baterai.level = 0.5;
    expect(baca()).toBe(0.5);
  });

  it.each([
    ["tidak didukung", {}],
    ["ditolak", { getBattery: () => Promise.reject(new Error("tidak boleh")) }],
    [
      "melempar galat",
      {
        getBattery: (): Promise<{ level: number }> => {
          throw new Error("tidak boleh");
        },
      },
    ],
  ])("%s: null", async (_nama, nav) => {
    const baca = pembacaBaterai(nav);
    await sebentar();
    expect(baca()).toBeNull();
  });
});
