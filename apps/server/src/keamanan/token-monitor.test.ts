import { describe, expect, it } from "vitest";
import {
  BATAS_TOKEN_MONITOR_PER_SESI,
  DaftarTokenMonitor,
  LAMA_TOKEN_MONITOR_MS,
} from "./token-monitor.js";
import { hashToken } from "./token.js";

const AWAL = 1_764_480_000_000;
function buat() {
  const jam = { t: AWAL };
  return { jam, daftar: new DaftarTokenMonitor(() => jam.t) };
}
function ok<T extends { ok: boolean }>(h: T): Extract<T, { ok: true }> {
  if (!h.ok) throw new Error("diharapkan ok");
  return h as Extract<T, { ok: true }>;
}

describe("DaftarTokenMonitor", () => {
  it("token baru bisa diperiksa dan mengembalikan ID sesinya", () => {
    const { daftar } = buat();
    const h = ok(daftar.buat("sesi0001"));
    expect(h.token).toMatch(/^[0-9a-f]{64}$/);
    expect(h.kedaluwarsa).toBe(AWAL + LAMA_TOKEN_MONITOR_MS);
    expect(daftar.dikenal(h.monitorId)).toBe(true);
    expect(daftar.periksa(h.monitorId, h.token)).toBe("sesi0001");
  });

  it("token salah, ID tak dikenal, dan masukan bukan teks ditolak", () => {
    const { daftar } = buat();
    const h = ok(daftar.buat("sesi0001"));
    expect(daftar.periksa(h.monitorId, "0".repeat(64))).toBeNull();
    expect(daftar.periksa(h.monitorId, "")).toBeNull();
    expect(daftar.periksa(h.monitorId, undefined)).toBeNull();
    expect(daftar.periksa(h.monitorId, 123)).toBeNull();
    expect(daftar.periksa("tidakada", h.token)).toBeNull();
    expect(daftar.dikenal("tidakada")).toBe(false);
  });

  it("token kedaluwarsa tepat pada 8 jam dan dibuang", () => {
    const { daftar, jam } = buat();
    const h = ok(daftar.buat("sesi0001"));
    jam.t = AWAL + LAMA_TOKEN_MONITOR_MS - 1;
    expect(daftar.periksa(h.monitorId, h.token)).toBe("sesi0001");
    jam.t = AWAL + LAMA_TOKEN_MONITOR_MS;
    expect(daftar.periksa(h.monitorId, h.token)).toBeNull();
    expect(daftar.dikenal(h.monitorId)).toBe(false);
  });

  it("batas 5 token per sesi; token ke-6 ditolak, sesi lain terpisah", () => {
    const { daftar } = buat();
    for (let i = 0; i < BATAS_TOKEN_MONITOR_PER_SESI; i++) ok(daftar.buat("sesi0001"));
    expect(daftar.buat("sesi0001")).toEqual({ ok: false, alasan: "batas_token_monitor" });
    expect(daftar.buat("sesi0002").ok).toBe(true);
  });

  it("token yang kedaluwarsa membebaskan slot", () => {
    const { daftar, jam } = buat();
    for (let i = 0; i < 5; i++) ok(daftar.buat("sesi0001"));
    jam.t += LAMA_TOKEN_MONITOR_MS;
    expect(daftar.buat("sesi0001").ok).toBe(true);
    expect(daftar.ukuran).toBe(1);
  });

  it("hapusSesi membuang token sesi itu saja", () => {
    const { daftar } = buat();
    const a = ok(daftar.buat("sesi0001"));
    const b = ok(daftar.buat("sesi0002"));
    daftar.hapusSesi("sesi0001");
    expect(daftar.periksa(a.monitorId, a.token)).toBeNull();
    expect(daftar.periksa(b.monitorId, b.token)).toBe("sesi0002");
    daftar.hapusSesi("tidakada"); // tidak error
  });

  it("bersihkan hanya membuang yang kedaluwarsa", () => {
    const { daftar, jam } = buat();
    ok(daftar.buat("sesi0001"));
    jam.t += 1000;
    const baru = ok(daftar.buat("sesi0001"));
    jam.t = AWAL + LAMA_TOKEN_MONITOR_MS; // yang pertama habis, yang kedua belum
    daftar.bersihkan();
    expect(daftar.ukuran).toBe(1);
    expect(daftar.periksa(baru.monitorId, baru.token)).toBe("sesi0001");
  });

  it("daftar kosong: bersihkan dan hapusSesi aman", () => {
    const { daftar } = buat();
    daftar.bersihkan();
    daftar.hapusSesi("sesi0001");
    expect(daftar.ukuran).toBe(0);
  });

  it("hanya hash yang disimpan, token asli tidak ada di dalam objek", () => {
    const { daftar } = buat();
    const h = ok(daftar.buat("sesi0001"));
    const isi = JSON.stringify([...(daftar as unknown as { entri: Map<string, unknown> }).entri.entries()]);
    expect(isi).not.toContain(h.token);
    expect(isi).toContain(hashToken(h.token));
  });

  it("dua token berbeda dan ID unik", () => {
    const { daftar } = buat();
    const a = ok(daftar.buat("sesi0001"));
    const b = ok(daftar.buat("sesi0001"));
    expect(a.token).not.toBe(b.token);
    expect(a.monitorId).not.toBe(b.monitorId);
    expect(daftar.periksa(a.monitorId, b.token)).toBeNull();
  });
});
