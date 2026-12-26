import { buatSinyal, PipelineEdge, type Sampel, type Telemetri } from "@iot/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HasilIzin } from "./izin.js";
import { BATAS_TANPA_SAMPEL_MS, buatPengendali, type KeadaanSensor, type OpsiPengendali } from "./pengendali.js";

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const T0 = 1_800_000_000_000;

function siapkan(ubah: Partial<OpsiPengendali> = {}) {
  let terima: ((s: Sampel) => void) | null = null;
  let sembunyi = false;
  let berubah: (() => void) | null = null;
  const catat = { mulai: 0, berhenti: 0 };
  const keadaan: KeadaanSensor[] = [];
  const hp: string[] = [];
  const terkirim: Telemetri[] = [];
  const hasil: unknown[] = [];
  const sambungSegera = vi.fn();
  const pengendali = buatPengendali({
    sumber: {
      mulai(f) {
        catat.mulai++;
        terima = f;
        return () => {
          catat.berhenti++;
          terima = null;
        };
      },
    },
    klien: {
      kirimTelemetri: (t) => terkirim.push(t),
      aturKeadaan: (k) => hp.push(k),
      sambungSegera,
    },
    halaman: {
      tersembunyi: () => sembunyi,
      pantau(f) {
        berubah = f;
        return () => (berubah = null);
      },
    },
    pada: { keadaan: (k) => keadaan.push(k), hasil: (h) => hasil.push(h) },
    ...ubah,
  });
  const nyalakan = (izin: HasilIzin = "diberikan") => pengendali.nyalakan(Promise.resolve(izin));
  const tampil = (ya: boolean) => {
    sembunyi = !ya;
    berubah?.();
  };
  let waktu = T0;
  /** kirim sinyal diam selama `ms` (waktu sampel terus naik) */
  const gerak = (ms: number) => {
    for (const s of buatSinyal({ aktivitas: "diam", durasi_ms: ms, t0: waktu }).sampel) terima?.(s);
    waktu += ms;
  };
  const satu = () => gerak(20);
  return {
    pengendali, nyalakan, tampil, gerak, satu, catat, keadaan, hp, terkirim, hasil, sambungSegera,
    mendengar: () => terima !== null,
    dipantau: () => berubah !== null,
  };
}

const habis = () => vi.advanceTimersByTimeAsync(BATAS_TANPA_SAMPEL_MS);

describe("pengendali: izin dan ada tidaknya sensor", () => {
  it("diizinkan: menunggu, lalu aktif dan online pada sampel sah pertama", async () => {
    const t = siapkan();
    await t.nyalakan();
    expect(t.keadaan).toEqual(["menunggu"]);
    expect(t.hp).toEqual([]);
    t.satu();
    t.satu();
    expect(t.keadaan).toEqual(["menunggu", "aktif"]);
    expect(t.hp).toEqual(["online"]);
  });

  it("izin ditolak: penonton, sensor tidak didengarkan", async () => {
    const t = siapkan();
    await t.nyalakan("ditolak");
    expect(t.keadaan).toEqual(["penonton"]);
    expect(t.catat.mulai).toBe(0);
  });

  it("3 detik tanpa sampel: penonton, pendengar dilepas, tidak pernah online", async () => {
    const t = siapkan();
    await t.nyalakan();
    await vi.advanceTimersByTimeAsync(BATAS_TANPA_SAMPEL_MS - 1);
    expect(t.keadaan).toEqual(["menunggu"]);
    await vi.advanceTimersByTimeAsync(1);
    expect(t.keadaan).toEqual(["menunggu", "penonton"]);
    expect(t.mendengar()).toBe(false);
    expect(t.hp).toEqual([]);
  });

  it("Coba lagi dari penonton memulai dari awal", async () => {
    const t = siapkan();
    await t.nyalakan("ditolak");
    await t.nyalakan();
    t.satu();
    expect(t.keadaan).toEqual(["penonton", "menunggu", "aktif"]);
  });

  it("ketukan ganda selagi izin ditunggu atau sensor jalan tidak menambah pendengar", async () => {
    const t = siapkan();
    await Promise.all([t.nyalakan(), t.nyalakan()]);
    t.satu();
    await t.nyalakan();
    expect(t.catat.mulai).toBe(1);
  });
});

describe("pengendali: sensor berhenti", () => {
  it("aktif lalu 3 detik sunyi: latar, menunggu lagi dengan titik waktu baru, lalu penonton", async () => {
    const t = siapkan();
    await t.nyalakan();
    t.gerak(1000);
    await habis();
    expect(t.keadaan).toEqual(["menunggu", "aktif", "menunggu"]);
    expect(t.hp).toEqual(["online", "latar"]);
    expect(t.catat.mulai).toBe(2);
    expect(t.mendengar()).toBe(true);
    await habis();
    expect(t.keadaan.at(-1)).toBe("penonton");
    expect(t.hp).toEqual(["online", "latar"]);
  });

  it("tiap sampel menunda batas 3 detik", async () => {
    const t = siapkan();
    await t.nyalakan();
    for (let i = 0; i < 4; i++) {
      t.satu();
      await vi.advanceTimersByTimeAsync(2000);
    }
    expect(t.keadaan).toEqual(["menunggu", "aktif"]);
  });

  it("jendela yang belum penuh dibuang sesudah sensor terhenti", async () => {
    const t = siapkan();
    await t.nyalakan();
    t.gerak(1900);
    await habis();
    t.gerak(1900);
    expect(t.terkirim).toEqual([]);
  });
});

describe("pengendali: halaman tersembunyi", () => {
  it("tersembunyi: latar dan sensor dilepas; tampil: menunggu lagi, lalu online", async () => {
    const t = siapkan();
    await t.nyalakan();
    t.satu();
    t.tampil(false);
    expect(t.keadaan.at(-1)).toBe("latar");
    expect(t.hp).toEqual(["online", "latar"]);
    expect(t.mendengar()).toBe(false);
    t.tampil(true);
    expect(t.keadaan.at(-1)).toBe("menunggu");
    t.satu();
    expect(t.hp).toEqual(["online", "latar", "online"]);
  });

  it("selama tersembunyi tidak menjadi penonton", async () => {
    const t = siapkan();
    await t.nyalakan();
    t.tampil(false);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(t.keadaan).toEqual(["menunggu", "latar"]);
    expect(t.hp).toEqual([]);
  });

  it("izin keluar selagi halaman tersembunyi: menunggu tampil dulu", async () => {
    const t = siapkan();
    t.tampil(false);
    await t.nyalakan();
    await habis();
    expect(t.keadaan).toEqual(["latar"]);
    expect(t.catat.mulai).toBe(0);
    t.tampil(true);
    expect(t.keadaan.at(-1)).toBe("menunggu");
    expect(t.mendengar()).toBe(true);
  });

  it("jendela sebelum tersembunyi dibuang, dan seq berlanjut", async () => {
    const t = siapkan();
    await t.nyalakan();
    t.gerak(4100); // dua jendela selesai, jendela ketiga baru terisi 100 ms
    t.tampil(false);
    t.tampil(true);
    t.gerak(2100);
    expect(t.terkirim.map((x) => x.seq)).toEqual([0, 1, 2]);
    expect(t.terkirim[2]!.ts).toBeGreaterThanOrEqual(T0 + 6100);
  });

  it("belum diizinkan atau penonton: perubahan tampilan tidak memulai sensor", async () => {
    const t = siapkan();
    t.tampil(false);
    t.tampil(true);
    await t.nyalakan("ditolak");
    t.tampil(false);
    t.tampil(true);
    expect(t.keadaan).toEqual(["penonton"]);
    expect(t.catat.mulai).toBe(0);
  });

  it("tiap tampil lagi minta klien menyambung segera, apa pun keadaan sensornya", () => {
    const t = siapkan();
    t.tampil(false);
    expect(t.sambungSegera).not.toHaveBeenCalled();
    t.tampil(true);
    expect(t.sambungSegera).toHaveBeenCalledTimes(1);
  });
});

describe("pengendali: kirim dan privasi", () => {
  it("yang dikirim hanya telemetri; hasil lengkap hanya untuk tampilan", async () => {
    const t = siapkan();
    await t.nyalakan();
    t.gerak(4100);
    expect(t.terkirim).toHaveLength(2);
    expect(t.terkirim).toEqual((t.hasil as { telemetri: Telemetri }[]).map((h) => h.telemetri));
    expect(Object.keys(t.terkirim[0]!).sort()).toEqual(
      ["activity", "battery", "bytes_raw", "confidence", "dom_freq_hz", "jumps", "mag_mean", "mag_std", "min_g", "n", "peak_g", "seq", "steps", "ts", "v", "window_ms"],
    );
  });

  it("level baterai diambil dari pembacanya", async () => {
    const t = siapkan({ bacaBaterai: () => 0.42 });
    await t.nyalakan();
    t.gerak(2100);
    expect(t.terkirim[0]!.battery).toBe(0.4);
  });

  it("galat di pipeline tidak mematikan sensor", async () => {
    const t = siapkan();
    await t.nyalakan();
    const tambah = vi.spyOn(PipelineEdge.prototype, "tambah").mockImplementationOnce(() => {
      throw new Error("bug");
    });
    expect(() => t.satu()).not.toThrow();
    tambah.mockRestore();
    t.gerak(2100);
    expect(t.terkirim).toHaveLength(1);
  });
});

describe("pengendali: selesai", () => {
  it("hentikan() melepas sensor, pewaktu, dan pemantau halaman", async () => {
    const t = siapkan();
    await t.nyalakan();
    t.satu();
    t.pengendali.hentikan();
    expect(t.mendengar()).toBe(false);
    expect(t.dipantau()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    await t.nyalakan();
    expect(t.catat.mulai).toBe(1);
  });

  it("hentikan() selagi izin ditunggu: tidak ada yang dinyalakan", async () => {
    const t = siapkan();
    const menunggu = t.nyalakan();
    t.pengendali.hentikan();
    await menunggu;
    expect(t.catat.mulai).toBe(0);
    expect(t.keadaan).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("pengendali: layar menyala", () => {
  function denganLayar() {
    const layar = { minta: vi.fn(), lepas: vi.fn() };
    return { layar, ...siapkan({ layar }) };
  }

  it("diminta saat sensor mulai dan tiap halaman tampil lagi, dilepas saat tersembunyi", async () => {
    const t = denganLayar();
    expect(t.layar.minta).not.toHaveBeenCalled();
    await t.nyalakan();
    expect(t.layar.minta).toHaveBeenCalledTimes(1);
    t.tampil(false);
    expect(t.layar.lepas).toHaveBeenCalledTimes(1);
    t.tampil(true);
    expect(t.layar.minta).toHaveBeenCalledTimes(2);
  });

  it("dilepas saat menjadi penonton", async () => {
    const t = denganLayar();
    await t.nyalakan();
    await habis();
    expect(t.layar.lepas).toHaveBeenCalledTimes(1);
  });

  it("dilepas saat selesai", async () => {
    const t = denganLayar();
    await t.nyalakan();
    t.pengendali.hentikan();
    expect(t.layar.lepas).toHaveBeenCalledTimes(1);
  });

  it("tidak diminta bila izin ditolak", async () => {
    const t = denganLayar();
    await t.nyalakan("ditolak");
    expect(t.layar.minta).not.toHaveBeenCalled();
  });
});

describe("pengendali: urutan kejadian di sekitar batas 3 detik", () => {
  it("tampil lagi memberi 3 detik penuh, sisa pewaktu lama tidak dipakai", async () => {
    const t = siapkan();
    await t.nyalakan();
    await vi.advanceTimersByTimeAsync(2000);
    t.tampil(false);
    t.tampil(true);
    await vi.advanceTimersByTimeAsync(BATAS_TANPA_SAMPEL_MS - 1);
    expect(t.keadaan.at(-1)).toBe("menunggu");
    await vi.advanceTimersByTimeAsync(1);
    expect(t.keadaan.at(-1)).toBe("penonton");
  });

  it("Coba lagi lalu halaman tersembunyi sebelum izin dijawab: latar, baru mendengar saat tampil", async () => {
    const t = siapkan();
    await t.nyalakan("ditolak");
    const janji = t.nyalakan();
    t.tampil(false);
    await janji;
    expect(t.keadaan).toEqual(["penonton", "latar"]);
    expect(t.mendengar()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    t.tampil(true);
    expect(t.mendengar()).toBe(true);
  });

  it("layar tidak dilepas saat sensor yang sempat jalan diberi kesempatan kedua", async () => {
    const layar = { minta: vi.fn(), lepas: vi.fn() };
    const t = siapkan({ layar });
    await t.nyalakan();
    t.satu();
    await habis();
    expect(layar.lepas).not.toHaveBeenCalled();
    expect(t.keadaan.at(-1)).toBe("menunggu");
  });
});
