/**
 * Uji menyeluruh pipeline edge (Tugas 2.9):
 *  T1 ketahanan akurasi (matriks aktivitas), T2 kasus batas, T3 fuzz (data acak/rusak),
 *  serta penutup celah cakupan di DetektorLompatan.
 *
 * Semua deterministik: sinyal dibangkitkan dengan benih tetap, waktu awal tetap, tanpa jaringan.
 */
import { describe, expect, it } from "vitest";
import { AKTIVITAS, G, type Aktivitas } from "../konstanta.js";
import { skemaTelemetri } from "../skema/telemetri.js";
import { DetektorLompatan } from "./lompatan.js";
import { PipelineEdge, type HasilJendela } from "./pipeline.js";
import { acakBerbenih, BAWAAN_SINYAL, buatSinyal, type AktivitasSintetis, type OpsiSinyal, type Sampel } from "./sinyal.js";

const T0 = 1764480000000;
const BENIH = Array.from({ length: 50 }, (_, i) => i + 1);
const SEMUA: AktivitasSintetis[] = ["diam", "jalan", "lari", "lompat", "kocok"];
/** Kelas yang diharapkan untuk tiap sinyal sintetis. */
const HARAPAN: Record<AktivitasSintetis, Aktivitas> = {
  diam: "diam",
  jalan: "jalan",
  lari: "lari",
  lompat: "lompat",
  kocok: "tidak_diketahui",
};

function jalankan(sampel: readonly Sampel[], pipa: PipelineEdge): HasilJendela[] {
  const hasil: HasilJendela[] = [];
  for (const s of sampel) {
    const h = pipa.tambah(s);
    if (h) hasil.push(h);
  }
  return hasil;
}

// ---------------------------------------------------------------------------
// T1: ketahanan akurasi (matriks aktivitas sebenarnya x hasil, per jendela)
// ---------------------------------------------------------------------------

interface Kondisi {
  nama: string;
  window_ms?: number;
  frek_sampel_hz?: number;
  jitter_ms?: number;
  /** pengali derau terhadap derau bawaan tiap aktivitas */
  pengaliDerau?: number;
}

type Matriks = Record<AktivitasSintetis, Record<Aktivitas, number>>;

interface HasilKondisi {
  matriks: Matriks;
  /** selisih (terdeteksi - kebenaran) per sinyal */
  selisihLangkah: Record<AktivitasSintetis, number[]>;
  selisihLompat: Record<AktivitasSintetis, number[]>;
}

function hitungKondisi(k: Kondisi): HasilKondisi {
  const w = k.window_ms ?? 2000;
  const jumlahJendela = 5;
  const kosong = () => Object.fromEntries(AKTIVITAS.map((a) => [a, 0])) as Record<Aktivitas, number>;
  const matriks = Object.fromEntries(SEMUA.map((a) => [a, kosong()])) as Matriks;
  const selisihLangkah = Object.fromEntries(SEMUA.map((a) => [a, [] as number[]])) as HasilKondisi["selisihLangkah"];
  const selisihLompat = Object.fromEntries(SEMUA.map((a) => [a, [] as number[]])) as HasilKondisi["selisihLompat"];

  for (const aktivitas of SEMUA) {
    for (const benih of BENIH) {
      const opsi: OpsiSinyal = {
        aktivitas,
        benih,
        t0: T0,
        // 50 ms ekstra supaya jendela ke-5 tertutup oleh sampel berikutnya
        durasi_ms: jumlahJendela * w + 50,
        frek_sampel_hz: k.frek_sampel_hz,
        jitter_ms: k.jitter_ms,
      };
      if (k.pengaliDerau !== undefined) opsi.derau = BAWAAN_SINYAL[aktivitas].derau * k.pengaliDerau;
      const { sampel, kebenaran } = buatSinyal(opsi);
      const hasil = jalankan(sampel, new PipelineEdge({ window_ms: w }));
      let langkah = 0;
      let lompatan = 0;
      for (const h of hasil) {
        matriks[aktivitas][h.telemetri.activity]++;
        langkah += h.telemetri.steps;
        lompatan += h.telemetri.jumps;
      }
      selisihLangkah[aktivitas].push(langkah - kebenaran.langkah);
      selisihLompat[aktivitas].push(lompatan - kebenaran.lompatan);
    }
  }
  return { matriks, selisihLangkah, selisihLompat };
}

const akurasi = (m: Matriks, a: AktivitasSintetis) => {
  const baris = m[a];
  const total = Object.values(baris).reduce((x, y) => x + y, 0);
  return baris[HARAPAN[a]] / total;
};
const maksMutlak = (xs: number[]) => Math.max(...xs.map(Math.abs));

// Tiap tes di sini mensimulasikan ratusan jendela sensor. Sendirian ±1–3 dtk, tetapi saat semua
// file tes berjalan paralel bisa melewati batas bawaan Vitest 5 dtk. Batas dinaikkan ke 30 dtk
// (disetujui lead 02-12-2026); ambang akurasi tidak diubah.
describe("T1 akurasi: 50 benih x 5 aktivitas pada berbagai kondisi sensor", { timeout: 30_000 }, () => {
  const kondisi: Kondisi[] = [
    { nama: "bawaan (50 Hz, jitter 2 ms, jendela 2 dtk)" },
    { nama: "laju sampel 30 Hz", frek_sampel_hz: 30 },
    { nama: "laju sampel 60 Hz", frek_sampel_hz: 60 },
    { nama: "laju sampel 100 Hz", frek_sampel_hz: 100 },
    { nama: "tanpa jitter", jitter_ms: 0 },
    { nama: "jitter besar 5 ms", jitter_ms: 5 },
    { nama: "jendela 1 dtk", window_ms: 1000 },
    { nama: "jendela 3 dtk", window_ms: 3000 },
    { nama: "jendela 5 dtk", window_ms: 5000 },
  ];

  for (const k of kondisi) {
    it(`akurasi per jendela >= 99% dan hitungan meleset paling banyak 1: ${k.nama}`, () => {
      const r = hitungKondisi(k);
      for (const a of SEMUA) {
        expect(akurasi(r.matriks, a), `${a} (${JSON.stringify(r.matriks[a])})`).toBeGreaterThanOrEqual(0.99);
        expect(maksMutlak(r.selisihLangkah[a]), `selisih langkah ${a}`).toBeLessThanOrEqual(1);
        expect(maksMutlak(r.selisihLompat[a]), `selisih lompatan ${a}`).toBeLessThanOrEqual(1);
      }
    });
  }

  it("kondisi bawaan: hitungan langkah dan lompatan persis sama dengan kunci jawaban", () => {
    const r = hitungKondisi({ nama: "bawaan" });
    for (const a of SEMUA) {
      expect(r.selisihLangkah[a].every((d) => d === 0), `langkah ${a}`).toBe(true);
      expect(r.selisihLompat[a].every((d) => d === 0), `lompatan ${a}`).toBe(true);
    }
  });

  it("derau dua kali lipat: empat aktivitas tetap >= 99%, kocok >= 95%, hitungan meleset paling banyak 1", () => {
    const r = hitungKondisi({ nama: "derau x2", pengaliDerau: 2 });
    for (const a of ["diam", "jalan", "lari", "lompat"] as const) {
      expect(akurasi(r.matriks, a), a).toBeGreaterThanOrEqual(0.99);
    }
    // keterbatasan tercatat: kocokan yang berderau tinggi kadang tampak seperti tolakan+melayang
    expect(akurasi(r.matriks, "kocok")).toBeGreaterThanOrEqual(0.95);
    for (const a of SEMUA) {
      expect(maksMutlak(r.selisihLangkah[a]), `langkah ${a}`).toBeLessThanOrEqual(1);
      expect(maksMutlak(r.selisihLompat[a]), `lompatan ${a}`).toBeLessThanOrEqual(1);
    }
  });

  it("matriks hasil sama persis bila dijalankan dua kali (deterministik)", () => {
    const a = hitungKondisi({ nama: "bawaan", window_ms: 1000 });
    const b = hitungKondisi({ nama: "bawaan", window_ms: 1000 });
    expect(a).toEqual(b);
  });
});

// ---------------------------------------------------------------------------
// T2: kasus batas
// ---------------------------------------------------------------------------

describe("T2 kasus batas: frekuensi dekat ambang", () => {
  /** Hitung berapa jendela tiap kelas untuk 10 benih jalan/lari dengan frekuensi dan amplitudo tertentu. */
  function kelasUntuk(frek_hz: number, amplitudo: number): Partial<Record<Aktivitas, number>> {
    const t: Partial<Record<Aktivitas, number>> = {};
    for (let benih = 1; benih <= 10; benih++) {
      const { sampel } = buatSinyal({ aktivitas: "jalan", benih, t0: T0, durasi_ms: 10050, frek_hz, amplitudo });
      for (const h of jalankan(sampel, new PipelineEdge())) {
        t[h.telemetri.activity] = (t[h.telemetri.activity] ?? 0) + 1;
      }
    }
    return t;
  }

  it("1,2 Hz dan 1,3 Hz dengan gerak kuat dikenali sebagai jalan", () => {
    expect(kelasUntuk(1.2, 2.5)).toEqual({ jalan: 50 });
    expect(kelasUntuk(1.3, 2.5)).toEqual({ jalan: 50 });
  });

  it("di bawah 1,2 Hz (1,0 dan 1,1 Hz) menjadi tidak_diketahui (keterbatasan tercatat)", () => {
    expect(kelasUntuk(1.0, 2.5)).toEqual({ tidak_diketahui: 50 });
    expect(kelasUntuk(1.1, 5)).toEqual({ tidak_diketahui: 50 });
  });

  it("2,2 Hz dikenali jalan; 2,3 Hz dan lebih dengan gerak sangat kuat (std > 3) menjadi lari", () => {
    expect(kelasUntuk(2.2, 2.5)).toEqual({ jalan: 50 });
    expect(kelasUntuk(2.3, 5)).toEqual({ lari: 50 });
    expect(kelasUntuk(2.5, 5)).toEqual({ lari: 50 });
  });

  it("di atas 2,3 Hz dengan gerak sedang (std 0,8-3,0) menjadi tidak_diketahui (celah yang diketahui)", () => {
    expect(kelasUntuk(2.4, 2.5)).toEqual({ tidak_diketahui: 50 });
    expect(kelasUntuk(2.5, 2.5)).toEqual({ tidak_diketahui: 50 });
  });

  it("hasil klasifikasi tidak pernah di luar daftar kelas yang sah di sepanjang rentang frekuensi", () => {
    for (let f = 0.5; f <= 4.0; f += 0.1) {
      for (const h of jalankan(buatSinyal({ aktivitas: "jalan", benih: 3, t0: T0, durasi_ms: 6050, frek_hz: f }).sampel, new PipelineEdge())) {
        expect(AKTIVITAS).toContain(h.telemetri.activity);
        expect(skemaTelemetri.safeParse(h.telemetri).success).toBe(true);
      }
    }
  });
});

describe("T2 kasus batas: amplitudo kecil", () => {
  const kelasUntukAmp = (amplitudo: number, benih: number) =>
    jalankan(buatSinyal({ aktivitas: "jalan", benih, t0: T0, durasi_ms: 6050, amplitudo }).sampel, new PipelineEdge());

  it("amplitudo 0 sampai 0,5 m/s2 dianggap diam dan tanpa langkah", () => {
    for (const amp of [0, 0.2, 0.5]) {
      for (const h of kelasUntukAmp(amp, 7)) {
        expect(h.telemetri.activity, `amplitudo ${amp}`).toBe("diam");
        expect(h.telemetri.steps).toBe(0);
      }
    }
  });

  it("amplitudo 1,5 m/s2 pada 1,8 Hz sudah dikenali jalan dengan langkah > 0", () => {
    for (const h of kelasUntukAmp(1.5, 7)) {
      expect(h.telemetri.activity).toBe("jalan");
      expect(h.telemetri.steps).toBeGreaterThan(0);
    }
  });

  it("amplitudo di zona abu-abu (0,8-1,2) tetap menghasilkan pesan valid dengan kelas yang sah", () => {
    for (const amp of [0.8, 1, 1.2]) {
      for (const benih of [1, 2, 3]) {
        for (const h of kelasUntukAmp(amp, benih)) {
          expect(skemaTelemetri.safeParse(h.telemetri).success).toBe(true);
          expect(["diam", "jalan", "tidak_diketahui"]).toContain(h.telemetri.activity);
        }
      }
    }
  });
});

describe("T2 kasus batas: jendela sangat kecil dan sampel kembar", () => {
  // Perilaku diubah di review 2.9 (disetujui lead): jendela < 8 sampel tidak dikirim.
  it("jendela berisi 1 sampai 7 sampel tidak dikirim dan tidak memakai seq", () => {
    for (let n = 1; n <= 7; n++) {
      const pipa = new PipelineEdge({ window_ms: 500 });
      for (let i = 0; i < n; i++) pipa.tambah({ t: T0 + i * 50, x: i % 2 ? 5 : 0, y: G, z: 0 });
      // sampel ini menutup jendela kecil tadi
      expect(pipa.tambah({ t: T0 + 500, x: 0, y: G, z: 0 }), `n = ${n}`).toBeNull();
      // jendela penuh berikutnya tetap mendapat seq 0
      let h: HasilJendela | null = null;
      for (let i = 1; i <= 11 && !h; i++) h = pipa.tambah({ t: T0 + 500 + i * 50, x: 0, y: G, z: 0 });
      expect(h, `n = ${n}`).not.toBeNull();
      expect(h!.telemetri.seq).toBe(0);
      expect(skemaTelemetri.safeParse(h!.telemetri).success).toBe(true);
    }
  });

  it("jendela tepat 8 sampel dikirim dan valid", () => {
    const pipa = new PipelineEdge({ window_ms: 500 });
    for (let i = 0; i < 8; i++) pipa.tambah({ t: T0 + i * 50, x: i % 2 ? 5 : 0, y: G, z: 0 });
    const h = pipa.tambah({ t: T0 + 500, x: 0, y: G, z: 0 });
    expect(h).not.toBeNull();
    expect(h!.telemetri.n).toBe(8);
    expect(skemaTelemetri.safeParse(h!.telemetri).success).toBe(true);
  });

  it("timestamp kembar dibuang: hasilnya sama dengan aliran tanpa sampel ganda", () => {
    const { sampel } = buatSinyal({ aktivitas: "jalan", benih: 5, t0: T0, durasi_ms: 6050 });
    const bersih = jalankan(sampel, new PipelineEdge()).map((h) => h.telemetri);
    const pipa = new PipelineEdge();
    const hasilGanda: HasilJendela[] = [];
    for (const s of sampel) {
      for (const ulang of [s, s, { ...s }]) {
        const h = pipa.tambah(ulang);
        if (h) hasilGanda.push(h);
      }
    }
    expect(hasilGanda.map((h) => h.telemetri)).toEqual(bersih);
    expect(pipa.dibuang).toBe(sampel.length * 2);
  });

  it("waktu mundur dibuang dan dihitung, pesan tetap valid dan seq tidak melompat", () => {
    const { sampel } = buatSinyal({ aktivitas: "lari", benih: 5, t0: T0, durasi_ms: 6050 });
    const pipa = new PipelineEdge();
    const hasil: HasilJendela[] = [];
    sampel.forEach((s, i) => {
      if (i % 10 === 5) pipa.tambah({ ...s, t: s.t - 1000 }); // sampel "dari masa lalu"
      const h = pipa.tambah(s);
      if (h) hasil.push(h);
    });
    expect(pipa.dibuang).toBeGreaterThan(0);
    expect(hasil.map((h) => h.telemetri.seq)).toEqual([0, 1, 2]);
    for (const h of hasil) expect(h.telemetri.activity).toBe("lari");
  });
});

describe("T2 kasus batas: jeda panjang (layar mati) di tingkat pipeline", () => {
  it("setelah jeda 10 menit tidak ada jendela kosong, seq berlanjut, dan jendela baru dimulai dari sampel pertama sesudah jeda", () => {
    const pipa = new PipelineEdge();
    const sebelum = buatSinyal({ aktivitas: "jalan", benih: 3, t0: T0, durasi_ms: 6050 }).sampel;
    const sesudah = buatSinyal({ aktivitas: "jalan", benih: 4, t0: T0 + 600_000, durasi_ms: 6050 }).sampel;
    const hasil = jalankan([...sebelum, ...sesudah], pipa);

    // sisa kecil sebelum jeda (< 8 sampel) tidak dikirim (review 2.9), jadi seq tetap rapat
    expect(hasil.map((h) => h.telemetri.seq)).toEqual([0, 1, 2, 3, 4, 5]);
    for (const h of hasil) {
      expect(h.telemetri.n).toBeGreaterThanOrEqual(8);
      expect(skemaTelemetri.safeParse(h.telemetri).success).toBe(true);
    }
    // jendela ke-4 (indeks 3) adalah jendela pertama sesudah jeda, mulai dari data baru
    expect(Math.abs(hasil[3]!.telemetri.ts - (T0 + 602_000))).toBeLessThanOrEqual(3);
    for (const h of hasil) expect(h.telemetri.activity).toBe("jalan");
  });

  it("reset() membuang jendela setengah jadi tetapi seq tetap berlanjut", () => {
    const pipa = new PipelineEdge();
    const s1 = buatSinyal({ aktivitas: "diam", benih: 1, t0: T0, durasi_ms: 4050 }).sampel;
    expect(jalankan(s1, pipa)).toHaveLength(2); // seq 0 dan 1
    pipa.reset();
    const s2 = buatSinyal({ aktivitas: "diam", benih: 2, t0: T0 + 1000, durasi_ms: 4050 }).sampel; // waktu "mundur" itu sah setelah reset
    const hasil2 = jalankan(s2, pipa);
    expect(hasil2.map((h) => h.telemetri.seq)).toEqual([2, 3]);
  });

  it("langkah tidak terbawa melewati reset: detektor mulai bersih", () => {
    const pipa = new PipelineEdge();
    jalankan(buatSinyal({ aktivitas: "jalan", benih: 1, t0: T0, durasi_ms: 4050 }).sampel, pipa);
    pipa.reset();
    const baru = jalankan(buatSinyal({ aktivitas: "jalan", benih: 1, t0: T0 + 100_000, durasi_ms: 4050 }).sampel, pipa);
    const murni = jalankan(buatSinyal({ aktivitas: "jalan", benih: 1, t0: T0 + 100_000, durasi_ms: 4050 }).sampel, new PipelineEdge());
    expect(baru.map((h) => h.telemetri.steps)).toEqual(murni.map((h) => h.telemetri.steps));
  });
});

// ---------------------------------------------------------------------------
// T3: fuzz
// ---------------------------------------------------------------------------

/** Aliran sampel acak/rusak dari generator berbenih. `ekstrem` menambah nilai sangat besar (<= 1e100). */
function aliranFuzz(benih: number, jumlah: number, ekstrem: boolean): Sampel[] {
  const acak = acakBerbenih(benih);
  const keluar: Sampel[] = [];
  let t = T0;
  let terakhir: Sampel | null = null;
  for (let i = 0; i < jumlah; i++) {
    // waktu maju 5-60 ms, sesekali loncat jauh (layar mati)
    t += acak() < 0.01 ? 3000 + acak() * 60_000 : 5 + acak() * 55;
    const r = acak();
    const normal = () => (acak() - 0.5) * 60;
    let s: Sampel = { t, x: normal(), y: normal() + G, z: normal() };
    if (r < 0.06) s = { ...s, [["x", "y", "z"][Math.floor(acak() * 3)]!]: NaN };
    else if (r < 0.1) s = { ...s, [["x", "y", "z"][Math.floor(acak() * 3)]!]: acak() < 0.5 ? Infinity : -Infinity };
    else if (r < 0.14 && ekstrem) s = { ...s, x: (acak() < 0.5 ? -1 : 1) * 10 ** (20 + acak() * 80) };
    else if (r < 0.18) s = { t, x: 0, y: 0, z: 0 };
    else if (r < 0.22) s = { ...s, t: t - acak() * 5000 }; // waktu mundur
    else if (r < 0.24) s = { ...s, t: acak() < 0.5 ? NaN : -Infinity };
    else if (r < 0.28 && terakhir) s = { ...terakhir }; // sampel kembar
    keluar.push(s);
    terakhir = s;
  }
  return keluar;
}

describe("T3 fuzz: ribuan sampel acak atau rusak", () => {
  const WINDOW = [500, 1000, 2000, 5000];

  it("PipelineEdge tidak pernah melempar dan setiap pesan lolos skemaTelemetri (24 benih x 1500 sampel)", () => {
    let totalPesan = 0;
    let totalBuang = 0;
    for (let benih = 1; benih <= 24; benih++) {
      const pipa = new PipelineEdge({ window_ms: WINDOW[benih % WINDOW.length]! });
      let seqBerikut = 0;
      for (const s of aliranFuzz(benih, 1500, true)) {
        const h = pipa.tambah(s);
        if (!h) continue;
        const r = skemaTelemetri.safeParse(h.telemetri);
        expect(r.success, `benih ${benih}: ${JSON.stringify(r.error?.issues)}`).toBe(true);
        expect(h.telemetri.seq).toBe(seqBerikut++);
        totalPesan++;
      }
      totalBuang += pipa.dibuang;
    }
    expect(totalPesan).toBeGreaterThan(100); // fuzz memang menghasilkan pesan, bukan lolos karena kosong
    expect(totalBuang).toBeGreaterThan(500); // dan memang banyak sampel rusak yang dibuang
  });

  it("fuzz juga aman dengan reset() acak di tengah aliran", () => {
    for (let benih = 100; benih < 108; benih++) {
      const acak = acakBerbenih(benih);
      const pipa = new PipelineEdge({ window_ms: 1000 });
      for (const s of aliranFuzz(benih, 1500, true)) {
        if (acak() < 0.005) pipa.reset();
        const h = pipa.tambah(s);
        if (h) expect(skemaTelemetri.safeParse(h.telemetri).success).toBe(true);
      }
    }
  });

  it("pembaca baterai yang rusak (melempar, NaN, di luar rentang, bukan angka) tidak merusak pesan", () => {
    const nilai: unknown[] = [NaN, Infinity, -3, 7, "0.5", undefined, null, 0.456];
    for (const [i, v] of nilai.entries()) {
      const pipa = new PipelineEdge({ bacaBaterai: () => v as number | null });
      const hasil = jalankan(buatSinyal({ aktivitas: "diam", benih: i + 1, t0: T0, durasi_ms: 2050 }).sampel, pipa);
      expect(hasil).toHaveLength(1);
      expect(skemaTelemetri.safeParse(hasil[0]!.telemetri).success, `baterai ${String(v)}`).toBe(true);
    }
    const melempar = new PipelineEdge({
      bacaBaterai: () => {
        throw new Error("baterai tidak tersedia");
      },
    });
    const h = jalankan(buatSinyal({ aktivitas: "diam", benih: 1, t0: T0, durasi_ms: 2050 }).sampel, melempar);
    expect(h[0]!.telemetri.battery).toBeNull();
  });

  it("nilai sensor sangat besar tetapi masih masuk akal secara angka (sampai 1e100) tidak melempar", () => {
    for (const besar of [1e6, 1e20, 1e100]) {
      const pipa = new PipelineEdge();
      for (let i = 0; i <= 150; i++) {
        const h = pipa.tambah({ t: T0 + i * 20, x: i % 2 ? besar : -besar, y: 0, z: 0 });
        if (h) {
          expect(skemaTelemetri.safeParse(h.telemetri).success).toBe(true);
          expect(h.telemetri.mag_mean).toBeLessThanOrEqual(200);
        }
      }
    }
  });

  it("sinyal dengan magnitude tetap di mana-mana tidak menghasilkan langkah (1e-15 derau float)", () => {
    const pipa = new PipelineEdge();
    const hasil: HasilJendela[] = [];
    for (let i = 0; i <= 150; i++) {
      const h = pipa.tambah({ t: T0 + i * 20, x: 0.1 * 3, y: 0.2 * 3, z: G });
      if (h) hasil.push(h);
    }
    expect(hasil.length).toBeGreaterThan(0);
    for (const h of hasil) {
      expect(h.telemetri.activity).toBe("diam");
      expect(h.telemetri.steps).toBe(0);
      expect(h.telemetri.dom_freq_hz).toBe(0);
    }
  });
});

describe("T3 fuzz: regresi BUG yang ditemukan di 2.9 (sudah diperbaiki)", () => {
  it("BUG-1: sampel dengan nilai terhingga sangat besar (+-1e308) tidak boleh membuat pipeline melempar galat", () => {
    const pipa = new PipelineEdge();
    for (let i = 0; i <= 150; i++) pipa.tambah({ t: T0 + i * 20, x: 1e308, y: 0, z: 0 });
  });

  it("BUG-1: satu sampel raksasa (1e200) tidak boleh melempar galat saat jendelanya selesai", () => {
    const pipa = new PipelineEdge();
    const sampel = buatSinyal({ aktivitas: "jalan", benih: 2, t0: T0, durasi_ms: 4050 }).sampel;
    sampel[10] = { ...sampel[10]!, x: 1e200 };
    jalankan(sampel, pipa);
  });

  it("BUG-1b: setelah satu sampel raksasa, penghitung langkah tidak boleh mati permanen (garis dasar jadi NaN)", () => {
    const pipa = new PipelineEdge();
    const sampel = buatSinyal({ aktivitas: "jalan", benih: 2, t0: T0, durasi_ms: 12050 }).sampel;
    let langkahSesudah = 0;
    sampel.forEach((s, i) => {
      let h: HasilJendela | null = null;
      try {
        h = pipa.tambah(i === 10 ? { ...s, x: 1e200 } : s);
      } catch {
        // galat dari BUG-1 diabaikan di sini; yang diuji hanya keadaan sesudahnya
      }
      if (h && i > 150) langkahSesudah += h.telemetri.steps;
    });
    expect(langkahSesudah).toBeGreaterThan(0); // jalan 1,8 Hz seharusnya ±14 langkah per jendela
  });

  it("BUG-2: timestamp >= 2^53 (finite) tidak boleh menghasilkan pesan yang ditolak skemaTelemetri", () => {
    const pipa = new PipelineEdge();
    for (let i = 0; i <= 150; i++) {
      const h = pipa.tambah({ t: 2 ** 53 + i * 2048, x: 0, y: G, z: 0 });
      if (h) expect(skemaTelemetri.safeParse(h.telemetri).success).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------
// Penutup celah cakupan: DetektorLompatan (baris 60-61)
// ---------------------------------------------------------------------------

describe("DetektorLompatan: batas waktu menunggu pendaratan habis tepat saat sampel melayang berikutnya datang", () => {
  const sampelG = (t: number, g: number): Sampel => ({ t, x: 0, y: g * G, z: 0 });

  it("lompatan berikutnya tetap terhitung, karena sampel yang mengakhiri penantian langsung dianggap awal melayang baru", () => {
    const d = new DetektorLompatan();
    const s: Sampel[] = [
      sampelG(0, 1),
      sampelG(10, 0.05), // mulai melayang
      sampelG(150, 0.05),
      sampelG(160, 1), // melayang >= 100 ms berakhir, tanpa puncak pendaratan -> menunggu
      sampelG(700, 0.05), // 540 ms > 400 ms: penantian habis, sekaligus awal melayang baru
      sampelG(850, 0.05),
      sampelG(860, 3.5), // pendaratan lompatan kedua
    ];
    expect(d.proses(s)).toBe(1);
  });

  it("penantian habis lalu sampel biasa (bukan melayang) tidak menghasilkan lompatan", () => {
    const d = new DetektorLompatan();
    const s: Sampel[] = [sampelG(0, 0.05), sampelG(150, 0.05), sampelG(160, 1), sampelG(700, 1), sampelG(710, 3.5)];
    expect(d.proses(s)).toBe(0);
  });
});
