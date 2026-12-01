/**
 * T4 Ujung-ke-ujung: perangkat (edge) -> JSON -> "server" (zod + topik).
 * Meniru yang akan dilakukan server di Fase 3, tanpa jaringan sungguhan.
 */
import { describe, expect, it } from "vitest";
import { PipelineEdge } from "./edge/pipeline.js";
import { buatSinyal, type AktivitasSintetis } from "./edge/sinyal.js";
import { UKURAN_MAKS_PAYLOAD, WAKTU_MAKS } from "./konstanta.js";
import { skemaTelemetri, type Telemetri } from "./skema/telemetri.js";
import { filterSemuaTopikSesi, topikPerangkat, topikSesi, uraiTopik } from "./topik.js";

const T0 = 1764480000000;
const SESI = "sesi2026ab";
const HP_A = "hpbudi0001";
const HP_B = "hpsiti0002";
/** Ukuran teks dalam byte UTF-8 (sama seperti yang dihitung broker). */
const ukuranByte = (teks: string) => new TextEncoder().encode(teks).length;
const SEMUA: AktivitasSintetis[] = ["diam", "jalan", "lari", "lompat", "kocok"];

/** Kirim lewat "kabel": serialisasi ke teks lalu urai kembali, seperti pesan MQTT. */
const lewatKabel = (t: Telemetri): { teks: string; terurai: unknown } => {
  const teks = JSON.stringify(t);
  return { teks, terurai: JSON.parse(teks) };
};

function semuaTelemetri(window_ms: number): Telemetri[] {
  const hasil: Telemetri[] = [];
  for (const aktivitas of SEMUA) {
    for (const benih of [1, 2, 3]) {
      const pipa = new PipelineEdge({ window_ms, bacaBaterai: () => 0.876 });
      for (const s of buatSinyal({ aktivitas, benih, t0: T0, durasi_ms: window_ms * 4 + 50 }).sampel) {
        const h = pipa.tambah(s);
        if (h) hasil.push(h.telemetri);
      }
    }
  }
  return hasil;
}

describe("T4 telemetri lewat JSON seperti di server", () => {
  for (const w of [500, 2000, 5000]) {
    it(`jendela ${w} ms: JSON.parse lalu skemaTelemetri.parse mengembalikan pesan yang sama persis`, () => {
      const semua = semuaTelemetri(w);
      expect(semua.length).toBeGreaterThan(40);
      for (const t of semua) {
        const { terurai } = lewatKabel(t);
        expect(skemaTelemetri.parse(terurai)).toEqual(t);
      }
    });

    it(`jendela ${w} ms: ukuran payload di bawah batas dan jauh lebih kecil daripada data mentah`, () => {
      for (const t of semuaTelemetri(w)) {
        const { teks } = lewatKabel(t);
        const byte = ukuranByte(teks);
        expect(byte).toBeLessThan(UKURAN_MAKS_PAYLOAD);
        // inti edge: ringkasan lebih kecil daripada mengirim semua sampel mentah (kecuali jendela hampir kosong)
        if (t.n >= 10) expect(byte).toBeLessThan(t.bytes_raw);
      }
    });
  }

  it("pesan terbesar yang mungkin lolos skema (semua angka maksimum) tetap di bawah batas payload", () => {
    const terbesar: Telemetri = {
      v: 1,
      seq: Number.MAX_SAFE_INTEGER,
      ts: WAKTU_MAKS, // batas atas waktu sejak review 2.9
      window_ms: 5000,
      n: 1000,
      // aktivitas terpanjang; aturan kewajaran C1 mewajibkan steps = 0 dan jumps = 0 untuknya
      activity: "tidak_diketahui",
      confidence: 0.123456789012345,
      steps: 0,
      jumps: 0,
      mag_mean: 199.99999999999997,
      mag_std: 199.99999999999997,
      dom_freq_hz: 24.999999999999996,
      peak_g: 19.999999999999996,
      min_g: 0.00000000000001,
      battery: 0.99999999999999,
      bytes_raw: 100_000,
    };
    expect(skemaTelemetri.safeParse(terbesar).success).toBe(true);
    expect(ukuranByte(JSON.stringify(terbesar))).toBeLessThan(UKURAN_MAKS_PAYLOAD);
  });

  it("angka yang keluar dari pipeline dibulatkan sehingga teks JSON ringkas dan tanpa notasi ilmiah", () => {
    for (const t of semuaTelemetri(2000)) {
      const { teks } = lewatKabel(t);
      expect(teks).not.toMatch(/e[+-]?\d/i);
      expect(teks).not.toContain("NaN");
      for (const nilai of [t.mag_mean, t.mag_std, t.peak_g, t.min_g, t.confidence]) {
        expect(Math.round(nilai * 100) / 100).toBe(nilai);
      }
    }
  });

  it("pesan yang rusak di jalan ditolak server: field tambahan, tipe salah, versi salah, JSON terpotong", () => {
    const t = semuaTelemetri(2000)[0]!;
    expect(skemaTelemetri.safeParse({ ...t, nama_asli: "Budi" }).success).toBe(false);
    expect(skemaTelemetri.safeParse({ ...t, steps: "3" }).success).toBe(false);
    expect(skemaTelemetri.safeParse({ ...t, v: 2 }).success).toBe(false);
    expect(skemaTelemetri.safeParse({ ...t, activity: "terbang" }).success).toBe(false);
    expect(skemaTelemetri.safeParse({ ...t, min_g: t.peak_g + 1 }).success).toBe(false);
    expect(() => JSON.parse(JSON.stringify(t).slice(0, 40))).toThrow();
  });

  it("data mentah tidak ikut terkirim: pesan hanya berisi field ringkasan yang dikenal", () => {
    const dikenal = new Set(["v", "seq", "ts", "window_ms", "n", "activity", "confidence", "steps", "jumps", "mag_mean", "mag_std", "dom_freq_hz", "peak_g", "min_g", "battery", "bytes_raw"]);
    for (const t of semuaTelemetri(2000)) {
      for (const kunci of Object.keys(JSON.parse(JSON.stringify(t)) as object)) expect(dikenal.has(kunci), kunci).toBe(true);
    }
  });
});

describe("T4 topik MQTT untuk telemetri", () => {
  it("topik dari helper bisa diurai kembali ke sesi, perangkat, dan jenis yang sama", () => {
    const topik = topikPerangkat(SESI, HP_A, "telemetri");
    expect(topik).toBe(`kelas/${SESI}/perangkat/${HP_A}/telemetri`);
    expect(uraiTopik(topik)).toEqual({ jenis: "telemetri", sesi: SESI, perangkat: HP_A });
  });

  it("topik sesi (siaran, statistik, metrik) bisa diurai kembali", () => {
    for (const jenis of ["siaran", "statistik", "metrik"] as const) {
      expect(uraiTopik(topikSesi(SESI, jenis))).toEqual({ jenis, sesi: SESI });
    }
  });

  it("perangkat A tidak bisa membentuk topik perangkat B lewat id yang disusupi (/, +, #, spasi, huruf besar)", () => {
    const nakal = [`${HP_A}/../${HP_B}`, `${HP_A}/${HP_B}`, "+", "#", `${HP_A}#`, `${HP_A}+${HP_B}`, "HPBUDI0001", "hpbudi 001", "", "hp", "a".repeat(17)];
    for (const id of nakal) {
      expect(() => topikPerangkat(SESI, id, "telemetri"), `id "${id}"`).toThrow();
      expect(() => topikPerangkat(id, HP_A, "telemetri"), `sesi "${id}"`).toThrow();
    }
  });

  it("topik milik A dan B tidak pernah sama, dan uraiannya menunjuk perangkat yang benar", () => {
    const a = topikPerangkat(SESI, HP_A, "telemetri");
    const b = topikPerangkat(SESI, HP_B, "telemetri");
    expect(a).not.toBe(b);
    const ua = uraiTopik(a);
    const ub = uraiTopik(b);
    expect(ua && "perangkat" in ua ? ua.perangkat : null).toBe(HP_A);
    expect(ub && "perangkat" in ub ? ub.perangkat : null).toBe(HP_B);
  });

  it("topik palsu atau berwildcard tidak diurai (null)", () => {
    const palsu = [
      `kelas/${SESI}/perangkat/+/telemetri`,
      `kelas/${SESI}/perangkat/${HP_A}/#`,
      filterSemuaTopikSesi(SESI),
      `kelas/${SESI}/perangkat/${HP_A}/telemetri/ekstra`,
      `kelas/${SESI}/perangkat/${HP_A}`,
      `kelas//perangkat/${HP_A}/telemetri`,
      `kelas/${SESI}/perangkat//telemetri`,
      `lain/${SESI}/perangkat/${HP_A}/telemetri`,
      `kelas/${SESI}/device/${HP_A}/telemetri`,
      `kelas/${SESI}/perangkat/${HP_A}/rahasia`,
      `kelas/${SESI}/rahasia`,
      `$SYS/broker/clients`,
      "",
      "/",
    ];
    for (const t of palsu) expect(uraiTopik(t), t).toBeNull();
  });

  it("alur lengkap: pesan telemetri dari pipeline diterima hanya bila topiknya milik perangkat pengirim", () => {
    // "server" menerima (topik, payload); sah bila topik terurai sebagai telemetri dan payload lolos skema
    const terima = (topik: string, payload: string, pengirim: string): boolean => {
      const u = uraiTopik(topik);
      if (!u || u.jenis !== "telemetri" || !("perangkat" in u) || u.perangkat !== pengirim) return false;
      if (ukuranByte(payload) > UKURAN_MAKS_PAYLOAD) return false;
      try {
        return skemaTelemetri.safeParse(JSON.parse(payload)).success;
      } catch {
        return false;
      }
    };
    const [t] = semuaTelemetri(2000);
    const payload = JSON.stringify(t);
    expect(terima(topikPerangkat(SESI, HP_A, "telemetri"), payload, HP_A)).toBe(true);
    expect(terima(topikPerangkat(SESI, HP_B, "telemetri"), payload, HP_A)).toBe(false); // A memakai topik B
    expect(terima(topikPerangkat(SESI, HP_A, "status"), payload, HP_A)).toBe(false); // jenis topik salah
    expect(terima(topikPerangkat(SESI, HP_A, "telemetri"), "bukan json", HP_A)).toBe(false);
    expect(terima(topikPerangkat(SESI, HP_A, "telemetri"), JSON.stringify({ ...t, pad: "x".repeat(2000) }), HP_A)).toBe(false);
  });
});
