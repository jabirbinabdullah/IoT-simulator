import { describe, expect, it } from "vitest";
import { ambilKunciTab } from "./satu-tab.js";

const nama = () => `uji:${Math.random()}`;
const sebentar = () => new Promise((s) => setTimeout(s, 10));

describe("ambilKunciTab (Web Locks asli milik Node)", () => {
  it("tab kedua ditolak sampai tab pertama melepas", async () => {
    const n = nama();
    const pertama = await ambilKunciTab(n, navigator.locks);
    expect(pertama).not.toBeNull();
    expect(await ambilKunciTab(n, navigator.locks)).toBeNull();
    pertama!();
    await sebentar();
    const lagi = await ambilKunciTab(n, navigator.locks);
    expect(lagi).not.toBeNull();
    lagi!();
  });

  it("nama berbeda tidak saling menghalangi", async () => {
    const a = await ambilKunciTab(nama(), navigator.locks);
    const b = await ambilKunciTab(nama(), navigator.locks);
    expect(a && b).toBeTruthy();
    a!();
    b!();
  });

  it.each([
    ["API tidak ada", undefined],
    ["API menolak", { request: () => Promise.reject(new Error("SecurityError")) } as unknown as LockManager],
  ])("%s: jalan tanpa kunci", async (_nama, locks) => {
    expect(await ambilKunciTab(nama(), locks)).toBeTypeOf("function");
  });
});
