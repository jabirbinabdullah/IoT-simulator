import { describe, expect, it } from "vitest";
import { mintaIzin } from "./izin.js";

describe("mintaIzin", () => {
  it("tanpa requestPermission (Android, laptop): langsung boleh", async () => {
    expect(await mintaIzin({})).toBe("diberikan");
    expect(await mintaIzin(undefined)).toBe("diberikan");
  });

  // iOS hanya menampilkan permintaan izin bila dipanggil langsung di dalam ketukan.
  it("iOS: memanggil requestPermission seketika, sebagai metode objeknya", () => {
    let pemanggil: unknown;
    const api = {
      requestPermission() {
        pemanggil = this;
        return Promise.resolve("granted");
      },
    };
    void mintaIzin(api);
    expect(pemanggil).toBe(api);
  });

  it.each([
    ["granted", "diberikan"],
    ["denied", "ditolak"],
    ["default", "ditolak"],
  ])("iOS menjawab %s: %s", async (jawaban, hasil) => {
    expect(await mintaIzin({ requestPermission: () => Promise.resolve(jawaban) })).toBe(hasil);
  });

  it.each([
    ["menolak janji", () => Promise.reject(new Error("NotAllowedError"))],
    [
      "melempar galat",
      (): Promise<string> => {
        throw new Error("NotAllowedError");
      },
    ],
  ])("requestPermission %s: ditolak, tanpa galat keluar", async (_nama, requestPermission) => {
    expect(await mintaIzin({ requestPermission })).toBe("ditolak");
  });
});
