/** Hal yang sulit dipicu di broker asli, dengan klien mqtt tiruan dan pewaktu palsu. */
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buatKlien, JEDA_KURAS_MS, type OpsiKlien } from "./klien-mqtt.js";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function siapkan() {
  const dibuat: (EventEmitter & { end: ReturnType<typeof vi.fn>; publish: ReturnType<typeof vi.fn> })[] = [];
  const selesai: string[] = [];
  const klien = buatKlien({
    url: "ws://x/mqtt",
    sesiId: "s4n8w2p6",
    deviceId: "a8k2m9x0q1",
    token: "a".repeat(64),
    selisihJamMs: 0,
    acak: () => 0.999999,
    sambung: (() => {
      const c = Object.assign(new EventEmitter(), {
        end: vi.fn(),
        subscribe: vi.fn(),
        // PUBACK status langsung datang
        publish: vi.fn((_topik: string, _isi: string, _opsi: unknown, sesudah?: () => void) => sesudah?.()),
      });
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

describe("klien MQTT: antrean dikirim bertahap", () => {
  const jendela = (seq: number) => ({ seq }) as unknown as Parameters<ReturnType<typeof buatKlien>["kirimTelemetri"]>[0];
  const terkirim = (c: { publish: ReturnType<typeof vi.fn> }) =>
    c.publish.mock.calls.filter(([topik]) => String(topik).endsWith("/telemetri")).map(([, isi]) => JSON.parse(String(isi)).seq);

  it("satu jendela per giliran; yang baru masuk ke belakang antrean", async () => {
    const t = siapkan();
    for (const seq of [0, 1, 2]) t.klien.kirimTelemetri(jendela(seq));
    t.dibuat[0]!.emit("connect");
    expect(terkirim(t.dibuat[0]!)).toEqual([0]);
    t.klien.kirimTelemetri(jendela(3));
    await vi.advanceTimersByTimeAsync(JEDA_KURAS_MS);
    expect(terkirim(t.dibuat[0]!)).toEqual([0, 1]);
    await vi.advanceTimersByTimeAsync(JEDA_KURAS_MS * 5);
    expect(terkirim(t.dibuat[0]!)).toEqual([0, 1, 2, 3]);
    t.klien.kirimTelemetri(jendela(4));
    expect(terkirim(t.dibuat[0]!)).toEqual([0, 1, 2, 3, 4]);
  });

  it("putus di tengah: sisa antrean tidak hilang", async () => {
    const t = siapkan();
    for (const seq of [0, 1, 2]) t.klien.kirimTelemetri(jendela(seq));
    t.dibuat[0]!.emit("connect");
    t.putus();
    await vi.advanceTimersByTimeAsync(1000);
    expect(terkirim(t.dibuat[0]!)).toEqual([0]);
    t.dibuat[1]!.emit("connect");
    await vi.advanceTimersByTimeAsync(JEDA_KURAS_MS * 3);
    expect(terkirim(t.dibuat[1]!)).toEqual([1, 2]);
  });

  it("mqtt.connect yang melempar galat tetap dicoba lagi", async () => {
    let n = 0;
    const keadaan: string[] = [];
    buatKlien({
      url: "ws://x/mqtt",
      sesiId: "s4n8w2p6",
      deviceId: "a8k2m9x0q1",
      token: "a".repeat(64),
      selisihJamMs: 0,
      acak: () => 0.999999,
      sambung: () => {
        n++;
        throw new Error("SecurityError");
      },
      pada: { keadaan: (k) => keadaan.push(k), selesai: () => {}, pesan: () => {} },
    });
    await vi.advanceTimersByTimeAsync(1000);
    expect(n).toBe(2);
    expect(keadaan).toContain("terputus");
  });
});

describe("klien MQTT: sambung segera (halaman tampil lagi)", () => {
  it("sedang menunggu jeda: langsung mencoba, dan pewaktu lama tidak membuat klien kedua", async () => {
    const t = siapkan();
    t.putus();
    t.klien.sambungSegera();
    expect(t.dibuat).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(t.dibuat).toHaveLength(2);
  });

  it.each([
    ["sedang menyambung", () => {}],
    ["sudah terhubung", (t: ReturnType<typeof siapkan>) => t.dibuat[0]!.emit("connect")],
    ["sudah dihentikan", (t: ReturnType<typeof siapkan>) => t.klien.hentikan()],
    [
      "dihentikan selagi menunggu jeda",
      (t: ReturnType<typeof siapkan>) => {
        t.putus();
        t.klien.hentikan();
      },
    ],
  ])("%s: tidak berbuat apa-apa", (_nama, lakukan) => {
    const t = siapkan();
    lakukan(t);
    t.klien.sambungSegera();
    expect(t.dibuat).toHaveLength(1);
  });
});
