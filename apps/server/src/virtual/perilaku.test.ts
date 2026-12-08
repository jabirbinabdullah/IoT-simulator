/**
 * Tes tugas 4.1: perilaku satu perangkat virtual (jadwal aktivitas → sinyal → pipeline edge).
 */
import { JENDELA_MS, skemaTelemetri, UKURAN_MAKS_PAYLOAD } from "@iot/shared";
import { describe, expect, it } from "vitest";
import { BATAS_LANGKAH, BATAS_LOMPATAN } from "../ingest/layanan-ingest.js";
import { CAMPURAN_AKTIVITAS, PerangkatSintetis, SEGMEN_JENDELA, type HasilPerangkat } from "./perilaku.js";

const T0 = 1_800_000_000_000;

/** Jalankan satu perangkat sebanyak `n` jendela berurutan; hasil null (jendela pertama) dibuang. */
function jalankan(benih: number, n: number): HasilPerangkat[] {
  const p = new PerangkatSintetis(benih);
  const hasil: HasilPerangkat[] = [];
  for (let i = 0; i < n; i++) {
    const h = p.jendela(T0 + i * JENDELA_MS);
    if (h) hasil.push(h);
  }
  return hasil;
}

/** 80 perangkat × 150 jendela (5 menit), dipakai bersama beberapa tes (lebih banyak membebani CPU). */
const semua = Array.from({ length: 80 }, (_, i) => jalankan(i + 1, 151));
const datar = semua.flat();

describe("PerangkatSintetis", () => {
  it("jendela pertama belum menghasilkan apa pun; sesudahnya satu pesan per jendela", () => {
    const p = new PerangkatSintetis(1);
    expect(p.jendela(T0)).toBeNull();
    for (let i = 1; i <= 5; i++) {
      const h = p.jendela(T0 + i * JENDELA_MS);
      expect(h?.telemetri.seq).toBe(i - 1);
      // ts = akhir jendela sebelumnya = awal jendela yang baru diminta (segar seperti HP)
      expect(h?.telemetri.ts).toBe(T0 + i * JENDELA_MS);
    }
  });

  it("benih yang sama menghasilkan pesan yang sama persis; benih lain berbeda", () => {
    expect(jalankan(7, 40)).toEqual(jalankan(7, 40));
    expect(jalankan(7, 40)).not.toEqual(jalankan(8, 40));
  });

  it("setiap pesan lolos skema dan muat dalam batas ukuran", () => {
    for (const { telemetri } of datar) {
      expect(skemaTelemetri.safeParse(telemetri).success).toBe(true);
      expect(Buffer.byteLength(JSON.stringify(telemetri))).toBeLessThanOrEqual(UKURAN_MAKS_PAYLOAD);
    }
  });

  it("klasifikasi sesuai aktivitas yang dibangkitkan (dikocok → tidak_diketahui)", () => {
    for (const asli of ["diam", "jalan", "lari", "lompat", "kocok"] as const) {
      const milik = datar.filter((h) => h.aktivitasAsli === asli);
      const harapan = asli === "kocok" ? "tidak_diketahui" : asli;
      const cocok = milik.filter((h) => h.telemetri.activity === harapan).length;
      expect(milik.length, asli).toBeGreaterThan(0);
      expect(cocok / milik.length, asli).toBeGreaterThanOrEqual(0.95);
    }
  });

  it("langkah dan lompatan selalu di bawah batas server (tidak ada yang dipotong)", () => {
    const detik = JENDELA_MS / 1000;
    for (const { telemetri } of datar) {
      expect(telemetri.steps).toBeLessThanOrEqual(BATAS_LANGKAH.isiPerDetik * detik);
      expect(telemetri.jumps).toBeLessThanOrEqual(BATAS_LOMPATAN.isiPerDetik * detik);
    }
    expect(datar.some((h) => h.telemetri.steps > 0)).toBe(true);
    expect(datar.some((h) => h.telemetri.jumps > 0)).toBe(true);
  });

  it("campuran aktivitas mendekati keputusan lead (40/35/15/8/2)", () => {
    expect(CAMPURAN_AKTIVITAS).toEqual({ diam: 40, jalan: 35, lari: 15, lompat: 8, kocok: 2 });
    for (const [aktivitas, persen] of Object.entries(CAMPURAN_AKTIVITAS)) {
      const nyata = (100 * datar.filter((h) => h.aktivitasAsli === aktivitas).length) / datar.length;
      expect(Math.abs(nyata - persen), aktivitas).toBeLessThan(3);
    }
  });

  it("satu aktivitas bertahan 10–40 detik sebelum diundi lagi", () => {
    expect(SEGMEN_JENDELA).toEqual({ min: 5, maks: 20 });
    // Undian bisa memilih aktivitas yang sama lagi, jadi yang bisa diuji: tidak ada deret < 5 jendela
    // kecuali yang terpotong di akhir pengamatan.
    for (const hasil of semua) {
      let panjang = 1;
      for (let i = 1; i < hasil.length; i++) {
        if (hasil[i]!.aktivitasAsli === hasil[i - 1]!.aktivitasAsli) panjang++;
        else {
          expect(panjang).toBeGreaterThanOrEqual(SEGMEN_JENDELA.min);
          panjang = 1;
        }
      }
    }
  });

  it("jeda panjang (penggerak tersendat): jendela terakhir tetap keluar, lalu lanjut di waktu baru", () => {
    const p = new PerangkatSintetis(3);
    p.jendela(T0);
    p.jendela(T0 + JENDELA_MS);
    const h = p.jendela(T0 + 60_000);
    expect(h?.telemetri.ts).toBe(T0 + 2 * JENDELA_MS);
    expect(p.jendela(T0 + 60_000 + JENDELA_MS)?.telemetri.ts).toBe(T0 + 60_000 + JENDELA_MS);
  });

  it("jam mundur: pipeline dimulai ulang, seq tetap berlanjut", () => {
    const p = new PerangkatSintetis(4);
    p.jendela(T0);
    expect(p.jendela(T0 + JENDELA_MS)?.telemetri.seq).toBe(0);
    expect(p.jendela(T0 - 3_600_000)).toBeNull();
    const h = p.jendela(T0 - 3_600_000 + JENDELA_MS);
    expect(h?.telemetri.seq).toBe(1);
    expect(h?.telemetri.ts).toBe(T0 - 3_600_000 + JENDELA_MS);
  });
});
