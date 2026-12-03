import { describe, expect, it } from "vitest";
import { periksaPesan, SELISIH_TS_MAKS_MS } from "./periksa-pesan.js";

const KINI = 1_764_480_000_000;

const telemetri = (o: Record<string, unknown> = {}) => ({
  v: 1,
  seq: 0,
  ts: KINI,
  window_ms: 2000,
  n: 100,
  activity: "diam",
  confidence: 0.9,
  steps: 0,
  jumps: 0,
  mag_mean: 9.81,
  mag_std: 0.1,
  dom_freq_hz: 0,
  peak_g: 1.02,
  min_g: 0.98,
  battery: 0.8,
  bytes_raw: 4800,
  ...o,
});
const buf = (x: unknown) => Buffer.from(JSON.stringify(x));

describe("periksaPesan: payload rusak", () => {
  it("UTF-8 tidak sah ditolak dengan alasan json", () => {
    expect(periksaPesan("telemetri", Buffer.from([0xff, 0xfe, 0x7b, 0x7d]), KINI)).toEqual({
      ok: false,
      alasan: "json",
    });
  });

  it("JSON rusak ditolak dengan alasan json", () => {
    expect(periksaPesan("telemetri", Buffer.from("{bukan json"), KINI)).toEqual({ ok: false, alasan: "json" });
    expect(periksaPesan("status", Buffer.from(""), KINI)).toEqual({ ok: false, alasan: "json" });
  });

  it("JSON sah tetapi bukan objek ditolak dengan alasan skema tanpa path", () => {
    expect(periksaPesan("telemetri", Buffer.from("[1,2]"), KINI)).toEqual({ ok: false, alasan: "skema" });
    expect(periksaPesan("status", Buffer.from("null"), KINI)).toEqual({ ok: false, alasan: "skema" });
  });
});

describe("periksaPesan: skema", () => {
  it("telemetri sah diterima dan dikembalikan apa adanya", () => {
    const h = periksaPesan("telemetri", buf(telemetri()), KINI);
    expect(h).toMatchObject({ ok: true, jenis: "telemetri" });
    if (h.ok && h.jenis === "telemetri") expect(h.pesan.seq).toBe(0);
  });

  it("field salah tipe ditolak: alasan skema dengan path nama field", () => {
    expect(periksaPesan("telemetri", buf(telemetri({ steps: "banyak" })), KINI)).toEqual({
      ok: false,
      alasan: "skema",
      path: "steps",
    });
  });

  it("aturan kewajaran (steps > batas jendela) ditolak dengan path steps", () => {
    const h = periksaPesan("telemetri", buf(telemetri({ steps: 50 })), KINI);
    expect(h).toEqual({ ok: false, alasan: "skema", path: "steps" });
  });

  it("pesan status dengan state tidak dikenal ditolak", () => {
    const h = periksaPesan("status", buf({ v: 1, state: "tidur", ts: KINI }), KINI);
    expect(h.ok).toBe(false);
    if (!h.ok) expect(h.alasan).toBe("skema");
  });

  it("path tidak pernah memuat nilai masukan", () => {
    const rahasia = "RAHASIA-123";
    const h = periksaPesan("telemetri", buf(telemetri({ activity: rahasia })), KINI);
    expect(h.ok).toBe(false);
    expect(JSON.stringify(h)).not.toContain(rahasia);
  });

  it("kunci tak dikenal tidak bocor ke path (path kosong)", () => {
    const kunciAneh = "kunci_Rahasia<script>";
    const h = periksaPesan("telemetri", buf(telemetri({ [kunciAneh]: 1 })), KINI);
    expect(h).toEqual({ ok: false, alasan: "skema" });
    expect(JSON.stringify(h)).not.toContain("script");
  });

  it("kunci tak dikenal berhuruf kecil juga tidak muncul di hasil", () => {
    const h = periksaPesan("telemetri", buf(telemetri({ nim_mahasiswa: "2101" })), KINI);
    expect(h.ok).toBe(false);
    expect(JSON.stringify(h)).not.toContain("nim_mahasiswa");
    expect(JSON.stringify(h)).not.toContain("2101");
  });
});

describe("periksaPesan: batas waktu ts (B10)", () => {
  it("ts tepat 1 hari di depan atau di belakang jam server lolos", () => {
    expect(periksaPesan("telemetri", buf(telemetri({ ts: KINI + SELISIH_TS_MAKS_MS })), KINI).ok).toBe(true);
    expect(periksaPesan("telemetri", buf(telemetri({ ts: KINI - SELISIH_TS_MAKS_MS })), KINI).ok).toBe(true);
  });

  it("ts lebih dari 1 hari (satu milidetik saja) ditolak dengan alasan ts dan path ts", () => {
    for (const ts of [KINI + SELISIH_TS_MAKS_MS + 1, KINI - SELISIH_TS_MAKS_MS - 1]) {
      expect(periksaPesan("telemetri", buf(telemetri({ ts })), KINI)).toEqual({ ok: false, alasan: "ts", path: "ts" });
    }
  });

  it("status online dengan ts terlalu jauh juga ditolak", () => {
    const h = periksaPesan("status", buf({ v: 1, state: "online", ts: KINI + 2 * SELISIH_TS_MAKS_MS }), KINI);
    expect(h).toEqual({ ok: false, alasan: "ts", path: "ts" });
  });

  it("status offline tanpa ts (Last Will) lolos", () => {
    const h = periksaPesan("status", buf({ v: 1, state: "offline" }), KINI);
    expect(h).toMatchObject({ ok: true, jenis: "status" });
  });

  it("status offline dengan ts basi ditolak", () => {
    const h = periksaPesan("status", buf({ v: 1, state: "offline", ts: 5 }), KINI);
    expect(h).toEqual({ ok: false, alasan: "ts", path: "ts" });
  });
});
