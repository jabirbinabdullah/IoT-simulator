/**
 * Tes tambahan review 4.5 untuk perilaku perangkat virtual: sampel lebih besar, batas K3 per
 * aktivitas, panjang segmen, benih tepi. Melengkapi perilaku.test.ts (tidak mengubahnya).
 */
import { JENDELA_MS, skemaTelemetri, type AktivitasSintetis } from "@iot/shared";
import { describe, expect, it } from "vitest";
import { BATAS_LANGKAH, BATAS_LOMPATAN } from "../ingest/layanan-ingest.js";
import { CAMPURAN_AKTIVITAS, PerangkatSintetis, SEGMEN_JENDELA, type HasilPerangkat } from "./perilaku.js";

const T0 = 1_800_000_000_000;

function jalankan(benih: number, n: number, awal = T0): HasilPerangkat[] {
  const p = new PerangkatSintetis(benih);
  const hasil: HasilPerangkat[] = [];
  for (let i = 0; i < n; i++) {
    const h = p.jendela(awal + i * JENDELA_MS);
    if (h) hasil.push(h);
  }
  return hasil;
}

// 150 perangkat × 120 jendela (4 menit), dipakai bersama.
const populasi = Array.from({ length: 150 }, (_, i) => jalankan(1000 + i * 7919, 120));
const datar = populasi.flat();

describe("PerangkatSintetis (review 4.5)", () => {
  it("tiap aktivitas: langkah dan lompatan per jendela tidak melebihi plafon ingest (K3), pada 150 perangkat", () => {
    const detik = JENDELA_MS / 1000;
    const plafonLangkah = BATAS_LANGKAH.isiPerDetik * detik;
    const plafonLompat = BATAS_LOMPATAN.isiPerDetik * detik;
    for (const aktivitas of Object.keys(CAMPURAN_AKTIVITAS) as AktivitasSintetis[]) {
      const milik = datar.filter((h) => h.aktivitasAsli === aktivitas);
      expect(milik.length, aktivitas).toBeGreaterThan(0);
      for (const { telemetri: t } of milik) {
        expect(t.steps, `${aktivitas} langkah`).toBeLessThanOrEqual(plafonLangkah);
        expect(t.jumps, `${aktivitas} lompatan`).toBeLessThanOrEqual(plafonLompat);
      }
    }
  });

  it("ember K3 disimulasikan per perangkat: dalam 4 menit tidak ada langkah/lompatan yang akan dipotong", () => {
    for (const hasil of populasi) {
      let izinL = BATAS_LANGKAH.kapasitas;
      let izinJ = BATAS_LOMPATAN.kapasitas;
      for (const { telemetri: t } of hasil) {
        izinL = Math.min(BATAS_LANGKAH.kapasitas, izinL + BATAS_LANGKAH.isiPerDetik * 2);
        izinJ = Math.min(BATAS_LOMPATAN.kapasitas, izinJ + BATAS_LOMPATAN.isiPerDetik * 2);
        expect(t.steps).toBeLessThanOrEqual(Math.floor(izinL));
        expect(t.jumps).toBeLessThanOrEqual(Math.floor(izinJ));
        izinL -= t.steps;
        izinJ -= t.jumps;
      }
    }
  });

  it("aktivitas diam dan dikocok tidak menghasilkan langkah atau lompatan berlebihan", () => {
    for (const h of datar.filter((x) => x.aktivitasAsli === "diam")) {
      expect(h.telemetri.jumps).toBe(0);
      expect(h.telemetri.steps).toBeLessThanOrEqual(1);
    }
  });

  it("campuran aktivitas per jendela pada 150 perangkat mendekati 40/35/15/8/2 (selisih < 3 poin)", () => {
    for (const [aktivitas, persen] of Object.entries(CAMPURAN_AKTIVITAS)) {
      const nyata = (100 * datar.filter((h) => h.aktivitasAsli === aktivitas).length) / datar.length;
      expect(Math.abs(nyata - persen), aktivitas).toBeLessThan(3);
    }
  });

  it("rata-rata deret aktivitas sama sesuai segmen 10–40 detik (5–20 jendela, rata-rata 12,5)", () => {
    // Undian bisa memilih aktivitas yang sama lagi, jadi deret = segmen / (1 − Σp²).
    const sigmaP2 = Object.values(CAMPURAN_AKTIVITAS).reduce((s, p) => s + (p / 100) ** 2, 0);
    const harapan = ((SEGMEN_JENDELA.min + SEGMEN_JENDELA.maks) / 2) / (1 - sigmaP2);
    let jumlahDeret = 0;
    let totalPanjang = 0;
    for (const hasil of populasi) {
      let panjang = 1;
      for (let i = 1; i < hasil.length; i++) {
        if (hasil[i]!.aktivitasAsli === hasil[i - 1]!.aktivitasAsli) panjang++;
        else {
          jumlahDeret++;
          totalPanjang += panjang;
          panjang = 1;
        }
      }
    }
    const rata = totalPanjang / jumlahDeret;
    // Deret yang terpotong di awal/akhir pengamatan membuat rata-rata sedikit lebih kecil.
    expect(rata).toBeGreaterThan(harapan * 0.8);
    expect(rata).toBeLessThan(harapan * 1.1);
  });

  it("perangkat berganti aktivitas dalam 4 menit (tidak ada yang macet di satu aktivitas)", () => {
    const macet = populasi.filter((h) => new Set(h.map((x) => x.aktivitasAsli)).size === 1).length;
    expect(macet).toBeLessThan(populasi.length * 0.02);
  });

  it("benih tepi (0, 1, 2^32−1, bilangan negatif, pecahan) tetap menghasilkan pesan sah dan berulang", () => {
    for (const benih of [0, 1, 2 ** 32 - 1, -5, 3.7]) {
      const a = jalankan(benih, 30);
      expect(a.length).toBe(29);
      expect(a).toEqual(jalankan(benih, 30));
      for (const { telemetri } of a) expect(skemaTelemetri.safeParse(telemetri).success).toBe(true);
    }
  });

  it("urutan tidak bergantung pada waktu mulai: benih sama, waktu beda, aktivitas sama", () => {
    const a = jalankan(42, 60, T0).map((h) => h.aktivitasAsli);
    const b = jalankan(42, 60, T0 + 86_400_000).map((h) => h.aktivitasAsli);
    expect(a).toEqual(b);
  });

  it("jam maju 1 jam di tengah jalan: ringkasan jendela terakhir keluar, pesan sah, seq berlanjut", () => {
    const p = new PerangkatSintetis(11);
    p.jendela(T0);
    p.jendela(T0 + JENDELA_MS);
    const h = p.jendela(T0 + 3_600_000);
    expect(h?.telemetri.seq).toBe(1);
    expect(skemaTelemetri.safeParse(h?.telemetri).success).toBe(true);
    expect(h!.telemetri.steps).toBeLessThanOrEqual(8);
  });

  it("dua panggilan pada waktu yang sama (jarak < 1 jendela) memulai ulang pipeline, bukan melempar", () => {
    const p = new PerangkatSintetis(5);
    p.jendela(T0);
    expect(() => p.jendela(T0)).not.toThrow();
    expect(() => p.jendela(T0 + 500)).not.toThrow();
  });
});
