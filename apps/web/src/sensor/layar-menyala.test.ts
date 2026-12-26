import { describe, expect, it, vi } from "vitest";
import { buatLayarMenyala } from "./layar-menyala.js";

function siapkan() {
  const janji: { selesai(): void; gagal(): void }[] = [];
  const kunci: { released: boolean; release: ReturnType<typeof vi.fn<() => Promise<void>>> }[] = [];
  const api = {
    request: vi.fn(
      (_jenis: "screen") =>
        new Promise<(typeof kunci)[number]>((jawab, tolak) => {
          janji.push({
            selesai() {
              const k = { released: false, release: vi.fn(async () => void (k.released = true)) };
              kunci.push(k);
              jawab(k);
            },
            gagal: () => tolak(new Error("NotAllowedError")),
          });
        }),
    ),
  };
  const kabar: boolean[] = [];
  const layar = buatLayarMenyala(api, (menyala) => kabar.push(menyala));
  const sebentar = () => new Promise((s) => setTimeout(s, 0));
  return { api, janji, kunci, kabar, layar, sebentar };
}

describe("layar menyala (Wake Lock)", () => {
  it("meminta kunci layar, lalu melepasnya", async () => {
    const t = siapkan();
    t.layar.minta();
    t.janji[0]!.selesai();
    await t.sebentar();
    expect(t.api.request).toHaveBeenCalledWith("screen");
    expect(t.kabar).toEqual([true]);
    t.layar.lepas();
    expect(t.kunci[0]!.release).toHaveBeenCalled();
  });

  it("tidak meminta kunci kedua selagi masih dipegang atau ditunggu", async () => {
    const t = siapkan();
    t.layar.minta();
    t.layar.minta();
    t.janji[0]!.selesai();
    await t.sebentar();
    t.layar.minta();
    expect(t.api.request).toHaveBeenCalledTimes(1);
  });

  it("kunci yang sudah dilepas peramban diminta lagi", async () => {
    const t = siapkan();
    t.layar.minta();
    t.janji[0]!.selesai();
    await t.sebentar();
    t.kunci[0]!.released = true;
    t.layar.minta();
    expect(t.api.request).toHaveBeenCalledTimes(2);
  });

  it("kunci yang datang sesudah lepas() langsung dilepas", async () => {
    const t = siapkan();
    t.layar.minta();
    t.layar.lepas();
    t.janji[0]!.selesai();
    await t.sebentar();
    expect(t.kunci[0]!.release).toHaveBeenCalled();
    expect(t.kabar).toEqual([]);
  });

  it("ditolak: memberi tahu, dan bisa dicoba lagi", async () => {
    const t = siapkan();
    t.layar.minta();
    t.janji[0]!.gagal();
    await t.sebentar();
    expect(t.kabar).toEqual([false]);
    t.layar.minta();
    expect(t.api.request).toHaveBeenCalledTimes(2);
  });

  it("tidak didukung: memberi tahu, tanpa galat", () => {
    const kabar: boolean[] = [];
    const layar = buatLayarMenyala(undefined, (m) => kabar.push(m));
    layar.minta();
    layar.lepas();
    expect(kabar).toEqual([false]);
  });
});

// Halaman sempat tersembunyi lalu tampil lagi sebelum peramban menjawab permintaan pertama.
describe("layar menyala: jawaban terlambat sesudah halaman tampil lagi", () => {
  it("permintaan lama ditolak (halaman sempat tersembunyi): diminta lagi", async () => {
    const t = siapkan();
    t.layar.minta();
    t.layar.lepas();
    t.layar.minta();
    t.janji[0]!.gagal();
    await t.sebentar();
    expect(t.api.request).toHaveBeenCalledTimes(2);
  });

  it("kunci datang sudah dilepas peramban: diminta lagi", async () => {
    const t = siapkan();
    t.api.request.mockImplementationOnce(async () => ({ released: true, release: vi.fn(async () => {}) }));
    t.layar.minta();
    t.layar.lepas();
    t.layar.minta();
    await t.sebentar();
    expect(t.api.request).toHaveBeenCalledTimes(2);
  });
});
