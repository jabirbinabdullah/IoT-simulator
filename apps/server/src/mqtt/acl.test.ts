import { describe, expect, it } from "vitest";
import {
  cekConnect,
  cekPublish,
  cekSubscribe,
  panjangByte,
  type KonteksKlien,
  type PaketConnect,
  type PaketPublish,
} from "./acl.js";

const SESI = "sesi0001";
const LAIN = "sesi0002";
const A = "perangkat1";
const B = "perangkat2";

const hp = (o: Partial<Extract<KonteksKlien, { peran: "perangkat" }>> = {}): KonteksKlien => ({
  peran: "perangkat",
  sesiId: SESI,
  perangkatId: A,
  aktif: true,
  ...o,
});
const monitor: KonteksKlien = { peran: "monitor", sesiId: SESI, monitorId: "monitor01", aktif: true };

const paket = (o: Partial<PaketPublish> = {}): PaketPublish => ({
  topic: `kelas/${SESI}/perangkat/${A}/telemetri`,
  retain: false,
  qos: 0,
  payload: "{}",
  ...o,
});

describe("panjangByte", () => {
  it("menghitung byte, bukan karakter", () => {
    expect(panjangByte("abc")).toBe(3);
    expect(panjangByte("é")).toBe(2);
    expect(panjangByte("日本")).toBe(6);
    expect(panjangByte(Buffer.alloc(5))).toBe(5);
    expect(panjangByte("")).toBe(0);
  });
});

describe("cekPublish", () => {
  it("telemetri dan status milik sendiri lolos", () => {
    expect(cekPublish(hp(), paket())).toEqual({ ok: true });
    expect(cekPublish(hp(), paket({ topic: `kelas/${SESI}/perangkat/${A}/status`, qos: 1 }))).toEqual({ ok: true });
  });

  it("telemetri QoS 0 lolos tetapi QoS 1 dan 2 ditolak", () => {
    expect(cekPublish(hp(), paket({ qos: 1 }))).toEqual({ ok: false, alasan: "qos" });
    expect(cekPublish(hp(), paket({ qos: 2 }))).toEqual({ ok: false, alasan: "qos" });
  });

  it("status QoS 2 ditolak", () => {
    expect(cekPublish(hp(), paket({ topic: `kelas/${SESI}/perangkat/${A}/status`, qos: 2 }))).toEqual({
      ok: false,
      alasan: "qos",
    });
  });

  it("topik perangkat lain ditolak", () => {
    expect(cekPublish(hp(), paket({ topic: `kelas/${SESI}/perangkat/${B}/telemetri` }))).toEqual({
      ok: false,
      alasan: "bukan_topik_sendiri",
    });
  });

  it("topik milik sesi lain ditolak walau nama perangkat sendiri", () => {
    expect(cekPublish(hp(), paket({ topic: `kelas/${LAIN}/perangkat/${A}/telemetri` }))).toEqual({
      ok: false,
      alasan: "bukan_topik_sendiri",
    });
  });

  it.each(["perintah"])("jenis %s milik sendiri tidak boleh dipublish", (jenis) => {
    expect(cekPublish(hp(), paket({ topic: `kelas/${SESI}/perangkat/${A}/${jenis}` })).ok).toBe(false);
  });

  it.each(["siaran", "statistik", "metrik"])("topik sesi %s tidak boleh dipublish perangkat", (jenis) => {
    expect(cekPublish(hp(), paket({ topic: `kelas/${SESI}/${jenis}` }))).toEqual({
      ok: false,
      alasan: "jenis_tidak_boleh",
    });
  });

  it.each(["foo/bar", "", "$SYS/broker/uptime", "kelas/+/perangkat/+/telemetri", `kelas/${SESI}/#`])(
    "topik asing %j ditolak",
    (topic) => {
      expect(cekPublish(hp(), paket({ topic })).ok).toBe(false);
    },
  );

  it("retain ditolak", () => {
    expect(cekPublish(hp(), paket({ retain: true }))).toEqual({ ok: false, alasan: "retain" });
  });

  it("payload tepat 1024 byte lolos, 1025 byte ditolak", () => {
    expect(cekPublish(hp(), paket({ payload: "a".repeat(1024) })).ok).toBe(true);
    expect(cekPublish(hp(), paket({ payload: "a".repeat(1025) }))).toEqual({ ok: false, alasan: "ukuran" });
    expect(cekPublish(hp(), paket({ payload: Buffer.alloc(1025) }))).toEqual({ ok: false, alasan: "ukuran" });
  });

  it("string multibyte dihitung dalam byte: 600 huruf 'é' (1200 byte) ditolak", () => {
    expect(cekPublish(hp(), paket({ payload: "é".repeat(600) }))).toEqual({ ok: false, alasan: "ukuran" });
    expect(cekPublish(hp(), paket({ payload: "é".repeat(512) })).ok).toBe(true);
  });

  it("monitor tidak boleh publish apa pun", () => {
    expect(cekPublish(monitor, paket())).toEqual({ ok: false, alasan: "peran_tanpa_publish" });
  });

  it("perangkat yang sudah tidak aktif tidak boleh publish", () => {
    expect(cekPublish(hp({ aktif: false }), paket())).toEqual({ ok: false, alasan: "tidak_aktif" });
  });
});

describe("cekSubscribe", () => {
  it("perangkat boleh tiga topik persis dengan QoS dibatasi aturan topik", () => {
    expect(cekSubscribe(hp(), `kelas/${SESI}/perangkat/${A}/perintah`, 1)).toEqual({ ok: true, qos: 1 });
    expect(cekSubscribe(hp(), `kelas/${SESI}/perangkat/${A}/perintah`, 2)).toEqual({ ok: true, qos: 1 });
    expect(cekSubscribe(hp(), `kelas/${SESI}/perangkat/${A}/perintah`, 0)).toEqual({ ok: true, qos: 0 });
    expect(cekSubscribe(hp(), `kelas/${SESI}/siaran`, 1)).toEqual({ ok: true, qos: 1 });
    expect(cekSubscribe(hp(), `kelas/${SESI}/statistik`, 2)).toEqual({ ok: true, qos: 0 });
  });

  it.each([
    "#",
    "+",
    "$SYS/#",
    `kelas/${SESI}/#`,
    "kelas/+/siaran",
    `kelas/${SESI}/+`,
    `kelas/${LAIN}/siaran`,
    `kelas/${SESI}/perangkat/${B}/perintah`,
    `kelas/${SESI}/perangkat/+/perintah`,
    `kelas/${SESI}/perangkat/${A}/telemetri`,
    `kelas/${SESI}/metrik`,
    "",
  ])("perangkat tidak boleh berlangganan %j", (filter) => {
    expect(cekSubscribe(hp(), filter, 1)).toEqual({ ok: false, alasan: "filter_tidak_boleh" });
  });

  it("monitor hanya boleh kelas/{sesinya}/#", () => {
    // D5: monitor selalu mendapat QoS 0, walau meminta 1.
    expect(cekSubscribe(monitor, `kelas/${SESI}/#`, 1)).toEqual({ ok: true, qos: 0 });
    expect(cekSubscribe(monitor, `kelas/${SESI}/#`, 0)).toEqual({ ok: true, qos: 0 });
    for (const f of ["#", "+/#", "$SYS/#", `kelas/${LAIN}/#`, `kelas/${SESI}/siaran`, "kelas/+/#"]) {
      expect(cekSubscribe(monitor, f, 1).ok).toBe(false);
    }
  });

  it("D5: monitor yang meminta QoS 1 atau 2 tetap diberi QoS 0", () => {
    for (const q of [0, 1, 2]) {
      expect(cekSubscribe(monitor, `kelas/${SESI}/#`, q)).toEqual({ ok: true, qos: 0 });
    }
  });

  it("D5: aturan QoS perangkat tidak berubah (perintah dan siaran tetap QoS 1 bila diminta, statistik 0)", () => {
    expect(cekSubscribe(hp(), `kelas/${SESI}/perangkat/${A}/perintah`, 1)).toEqual({ ok: true, qos: 1 });
    expect(cekSubscribe(hp(), `kelas/${SESI}/siaran`, 1)).toEqual({ ok: true, qos: 1 });
    expect(cekSubscribe(hp(), `kelas/${SESI}/siaran`, 0)).toEqual({ ok: true, qos: 0 });
    expect(cekSubscribe(hp(), `kelas/${SESI}/statistik`, 1)).toEqual({ ok: true, qos: 0 });
  });

  it("klien yang tidak aktif ditolak", () => {
    expect(cekSubscribe(hp({ aktif: false }), `kelas/${SESI}/siaran`, 1)).toEqual({
      ok: false,
      alasan: "tidak_aktif",
    });
  });
});

describe("cekConnect", () => {
  const sah = (o: Partial<PaketConnect> = {}): PaketConnect => ({
    clientId: A,
    username: A,
    clean: true,
    keepalive: 30,
    ...o,
  });
  const willSah = {
    topic: `kelas/${SESI}/perangkat/${A}/status`,
    retain: false,
    qos: 1,
    payload: "{}",
  };

  it("CONNECT yang sah lolos, dengan atau tanpa will", () => {
    expect(cekConnect(sah())).toBeNull();
    expect(cekConnect(sah({ will: willSah }))).toBeNull();
    expect(cekConnect(sah({ will: null }))).toBeNull();
  });

  it("clean session false atau kosong ditolak", () => {
    expect(cekConnect(sah({ clean: false }))).toBe("bukan_clean_session");
    expect(cekConnect(sah({ clean: undefined }))).toBe("bukan_clean_session");
  });

  it("keepalive di luar 10 sampai 120 detik ditolak; batas tepat lolos", () => {
    for (const k of [0, 9, 121, -1, 1.5, Number.NaN]) {
      expect(cekConnect(sah({ keepalive: k }))).toBe("keepalive");
    }
    expect(cekConnect(sah({ keepalive: 10 }))).toBeNull();
    expect(cekConnect(sah({ keepalive: 120 }))).toBeNull();
  });

  it("clientId harus sama dengan username", () => {
    expect(cekConnect(sah({ clientId: B }))).toBe("client_id_beda");
    expect(cekConnect(sah({ username: undefined }))).toBe("client_id_beda");
    expect(cekConnect(sah({ username: "", clientId: "x" }))).toBe("client_id_beda");
  });

  it("username kosong dan clientId kosong: sama tetapi tidak dikenal (ditolak di tahap autentikasi)", () => {
    // Catatan: cekConnect sendiri meloloskan "" == ""; autentikasi yang menolak.
    expect(cekConnect(sah({ clientId: "", username: "" }))).toBeNull();
  });

  it("will ke topik lain ditolak", () => {
    const tolak = (topic: string) => cekConnect(sah({ will: { ...willSah, topic } }));
    expect(tolak(`kelas/${SESI}/perangkat/${B}/status`)).toBe("will_tidak_sah");
    expect(tolak(`kelas/${SESI}/perangkat/${A}/telemetri`)).toBe("will_tidak_sah");
    expect(tolak(`kelas/${SESI}/perangkat/${A}/perintah`)).toBe("will_tidak_sah");
    expect(tolak(`kelas/${SESI}/siaran`)).toBe("will_tidak_sah");
    expect(tolak("sembarang")).toBe("will_tidak_sah");
  });

  it("will dengan retain, QoS 2, atau payload lebih dari 1 KB ditolak", () => {
    expect(cekConnect(sah({ will: { ...willSah, retain: true } }))).toBe("will_tidak_sah");
    expect(cekConnect(sah({ will: { ...willSah, qos: 2 } }))).toBe("will_tidak_sah");
    expect(cekConnect(sah({ will: { ...willSah, payload: "a".repeat(1025) } }))).toBe("will_tidak_sah");
    expect(cekConnect(sah({ will: { ...willSah, payload: "a".repeat(1024) } }))).toBeNull();
  });
});
