import { describe, expect, it } from "vitest";
import { KUNCI_SIMPANAN, buatSimpanan, gantiNama, hapusMilik, pilihLayar, type SesiTersimpan } from "./simpanan.js";

const SESI: SesiTersimpan = {
  code: "K7P2QX",
  device_id: "a8k2m9x0q1",
  token: "a".repeat(64),
  session_id: "s4n8w2p6",
  session_title: "IoT — Pertemuan 5",
  nickname: "Rina",
  mqtt_path: "/mqtt",
  selisih_jam_ms: -250,
};

function gudangPalsu(awal: Record<string, string> = {}) {
  const isi = new Map(Object.entries(awal));
  return {
    isi,
    getItem: (k: string) => isi.get(k) ?? null,
    setItem: (k: string, v: string) => void isi.set(k, v),
    removeItem: (k: string) => void isi.delete(k),
  };
}

const tolak = () => {
  throw new Error("SecurityError");
};

describe("buatSimpanan", () => {
  it("menyimpan lalu membaca kembali, termasuk setelah muat ulang", () => {
    const gudang = gudangPalsu();
    buatSimpanan(() => gudang).simpan(SESI);
    expect(buatSimpanan(() => gudang).baca()).toEqual(SESI);
  });

  it("kosong → null", () => expect(buatSimpanan(() => gudangPalsu()).baca()).toBeNull());

  it("hapus menghilangkan simpanan", () => {
    const gudang = gudangPalsu();
    const simpanan = buatSimpanan(() => gudang);
    simpanan.simpan(SESI);
    simpanan.hapus();
    expect(simpanan.baca()).toBeNull();
    expect(gudang.isi.size).toBe(0);
  });

  it.each([
    "bukan json",
    "null",
    "{}",
    JSON.stringify({ ...SESI, token: "x" }),
    JSON.stringify({ ...SESI, mqtt_path: "//jahat/mqtt" }),
  ])("isi rusak %j diabaikan dan dibuang", (mentah) => {
    const gudang = gudangPalsu({ [KUNCI_SIMPANAN]: mentah });
    expect(buatSimpanan(() => gudang).baca()).toBeNull();
    expect(gudang.isi.size).toBe(0);
  });

  it.each([
    ["mengakses sessionStorage melempar", tolak],
    ["setiap operasi melempar", () => ({ getItem: tolak, setItem: tolak, removeItem: tolak })],
  ])("%s: tetap jalan dari memori", (_nama, ambil) => {
    const simpanan = buatSimpanan(ambil);
    expect(simpanan.baca()).toBeNull();
    simpanan.simpan(SESI);
    expect(simpanan.baca()).toEqual(SESI);
    simpanan.hapus();
    expect(simpanan.baca()).toBeNull();
  });
});

describe("buatSimpanan: menulis ditolak padahal ada isi lama", () => {
  it("sesi lama tidak muncul kembali", () => {
    const gudang = { ...gudangPalsu({ [KUNCI_SIMPANAN]: JSON.stringify(SESI) }), setItem: tolak };
    const simpanan = buatSimpanan(() => gudang);
    simpanan.simpan({ ...SESI, nickname: "Baru" });
    expect(simpanan.baca()?.nickname).toBe("Baru");
  });
});

describe("pilihLayar", () => {
  it("menampilkan layar gabung bila kode di alamat rusak", () => expect(pilihLayar("", SESI)).toBeNull());
  it("memakai simpanan bila kodenya sama", () => expect(pilihLayar("K7P2QX", SESI)).toBe(SESI));
  it("memakai simpanan bila alamat tanpa kode", () => expect(pilihLayar(null, SESI)).toBe(SESI));
  it("menampilkan layar gabung bila kodenya berbeda", () => expect(pilihLayar("ABC234", SESI)).toBeNull());
  it("menampilkan layar gabung bila belum ada simpanan", () => expect(pilihLayar("K7P2QX", null)).toBeNull());
});

describe("ubah simpanan hanya untuk perangkat yang sama", () => {
  const isi = () => {
    const simpanan = buatSimpanan(() => gudangPalsu());
    simpanan.simpan(SESI);
    return simpanan;
  };

  it("menghapus sesi perangkat itu", () => {
    const s = isi();
    hapusMilik(s, SESI.device_id);
    expect(s.baca()).toBeNull();
  });
  it("pesan terlambat dari perangkat lama tidak menghapus sesi baru", () => {
    const s = isi();
    hapusMilik(s, "perangkatlama");
    expect(s.baca()).toEqual(SESI);
  });
  it("mengganti nama perangkat itu saja", () => {
    const s = isi();
    gantiNama(s, "perangkatlama", "Lain");
    expect(s.baca()?.nickname).toBe("Rina");
    gantiNama(s, SESI.device_id, "Budi");
    expect(s.baca()?.nickname).toBe("Budi");
  });
});
