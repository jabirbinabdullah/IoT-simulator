/** Hal yang sulit dipicu di broker asli, dengan klien mqtt tiruan dan pewaktu palsu. */
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buatKlien, type OpsiKlien } from "./klien-mqtt.js";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function siapkan() {
  const dibuat: (EventEmitter & { end: ReturnType<typeof vi.fn> })[] = [];
  const selesai: string[] = [];
  const klien = buatKlien({
    url: "ws://x/mqtt",
    sesiId: "s4n8w2p6",
    deviceId: "a8k2m9x0q1",
    token: "a".repeat(64),
    selisihJamMs: 0,
    acak: () => 0.999999,
    sambung: (() => {
      const c = Object.assign(new EventEmitter(), { end: vi.fn(), subscribe: vi.fn(), publish: vi.fn() });
      dibuat.push(c);
      return c;
    }) as unknown as OpsiKlien["sambung"],
    pada: { keadaan: () => {}, selesai: (a) => selesai.push(a), pesan: () => {} },
  });
  const putus = () => dibuat.at(-1)!.emit("close");
  /** memastikan percobaan berikutnya dibuat tepat sesudah `ms` */
  const tepatSesudah = async (ms: number) => {
    const n = dibuat.length;
    await vi.advanceTimersByTimeAsync(ms - 1);
    expect(dibuat).toHaveLength(n);
    await vi.advanceTimersByTimeAsync(1);
    expect(dibuat).toHaveLength(n + 1);
  };
  return { klien, dibuat, selesai, putus, tepatSesudah };
}

describe("klien MQTT: jeda dan berhenti", () => {
  it("jeda bertambah, dan koneksi sebentar tidak mengembalikannya ke awal", async () => {
    const t = siapkan();
    t.putus();
    await t.tepatSesudah(1000);
    t.dibuat.at(-1)!.emit("connect");
    await vi.advanceTimersByTimeAsync(29_000);
    t.putus();
    await t.tepatSesudah(2000);
  });

  it("sesudah stabil 30 detik, jeda kembali ke 1 detik", async () => {
    const t = siapkan();
    t.putus();
    await t.tepatSesudah(1000);
    t.dibuat.at(-1)!.emit("connect");
    await vi.advanceTimersByTimeAsync(30_000);
    t.putus();
    await t.tepatSesudah(1000);
  });

  it("CONNACK 2: berhenti sebagai rusak", async () => {
    const t = siapkan();
    t.dibuat[0]!.emit("error", Object.assign(new Error("identifier rejected"), { code: 2 }));
    t.putus();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(t.selesai).toEqual(["rusak"]);
    expect(t.dibuat).toHaveLength(1);
  });

  it("sesudah hentikan(), peristiwa terlambat dari klien lama diabaikan", async () => {
    const t = siapkan();
    t.klien.hentikan();
    t.dibuat[0]!.emit("error", Object.assign(new Error("tidak berwenang"), { code: 5 }));
    t.putus();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(t.selesai).toEqual([]);
    expect(t.dibuat).toHaveLength(1);
    expect(t.dibuat[0]!.end).toHaveBeenCalledWith(true);
  });
});
