import { describe, expect, it } from "vitest";
import { StatusJoin } from "./status-join.js";

describe("StatusJoin", () => {
  it("sesi yang belum pernah diatur tidak terkunci", () => {
    expect(new StatusJoin().terkunci("sesi0001")).toBe(false);
  });

  it("bisa mengunci lalu membuka lagi", () => {
    const s = new StatusJoin();
    s.atur("sesi0001", true);
    expect(s.terkunci("sesi0001")).toBe(true);
    s.atur("sesi0001", false);
    expect(s.terkunci("sesi0001")).toBe(false);
  });

  it("mengunci berulang kali tetap terkunci", () => {
    const s = new StatusJoin();
    s.atur("sesi0001", true);
    s.atur("sesi0001", true);
    expect(s.terkunci("sesi0001")).toBe(true);
  });

  it("kunci satu sesi tidak memengaruhi sesi lain", () => {
    const s = new StatusJoin();
    s.atur("sesi0001", true);
    expect(s.terkunci("sesi0002")).toBe(false);
  });

  it("lupakan membuka kunci dan membuang ingatan sesi itu saja", () => {
    const s = new StatusJoin();
    s.atur("sesi0001", true);
    s.atur("sesi0002", true);
    s.lupakan("sesi0001");
    expect(s.terkunci("sesi0001")).toBe(false);
    expect(s.terkunci("sesi0002")).toBe(true);
  });

  it("membuka atau melupakan sesi yang tidak dikenal tidak melempar galat", () => {
    const s = new StatusJoin();
    expect(() => s.atur("tidakada", false)).not.toThrow();
    expect(() => s.lupakan("tidakada")).not.toThrow();
  });

  it("setiap objek punya ingatan sendiri (restart = semua terbuka)", () => {
    const a = new StatusJoin();
    a.atur("sesi0001", true);
    expect(new StatusJoin().terkunci("sesi0001")).toBe(false);
  });
});
