import { describe, expect, it } from "vitest";
import { GalatKonfigurasi, KATA_SANDI_CONTOH, bacaKonfigurasi } from "./konfigurasi.js";

const SANDI = "kata-sandi-dosen-kuat";
const dasar = { TEACHER_PASSWORD: SANDI };

function galatDari(env: Record<string, string | undefined>): GalatKonfigurasi {
  try {
    bacaKonfigurasi(env);
  } catch (e) {
    expect(e).toBeInstanceOf(GalatKonfigurasi);
    return e as GalatKonfigurasi;
  }
  throw new Error("seharusnya melempar galat");
}

describe("bacaKonfigurasi - nilai bawaan", () => {
  it("memakai nilai bawaan bila hanya kata sandi diisi", () => {
    expect(bacaKonfigurasi(dasar)).toEqual({
      kataSandiDosen: SANDI,
      port: 3000,
      host: "127.0.0.1",
      hariRetensi: 7,
      urlPublik: null,
      simpanVirtual: false,
      proxy: "cloudflare",
      lokasiDb: "data/kelas.sqlite",
    });
  });
  it("string kosong dianggap tidak diisi (memakai bawaan)", () => {
    const k = bacaKonfigurasi({
      ...dasar, PORT: "", HOST: "", RETENTION_DAYS: "", PUBLIC_URL: "", SIMPAN_VIRTUAL: "", DB_PATH: "",
    });
    expect(k.port).toBe(3000);
    expect(k.host).toBe("127.0.0.1");
    expect(k.hariRetensi).toBe(7);
    expect(k.urlPublik).toBeNull();
    expect(k.simpanVirtual).toBe(false);
    expect(k.lokasiDb).toBe("data/kelas.sqlite");
  });
  it("nilai undefined dianggap tidak diisi", () => {
    expect(bacaKonfigurasi({ ...dasar, PORT: undefined }).port).toBe(3000);
  });
});

describe("bacaKonfigurasi - TEACHER_PASSWORD", () => {
  it("wajib ada", () => {
    expect(galatDari({}).masalah.join()).toContain("TEACHER_PASSWORD");
  });
  it("string kosong ditolak", () => {
    expect(galatDari({ TEACHER_PASSWORD: "" }).masalah.join()).toContain("TEACHER_PASSWORD");
  });
  it("batas 12 karakter: 11 ditolak, 12 diterima", () => {
    galatDari({ TEACHER_PASSWORD: "a".repeat(11) });
    expect(bacaKonfigurasi({ TEACHER_PASSWORD: "a".repeat(12) }).kataSandiDosen).toHaveLength(12);
  });
  it("batas 200 karakter: 200 diterima, 201 ditolak", () => {
    expect(bacaKonfigurasi({ TEACHER_PASSWORD: "a".repeat(200) }).kataSandiDosen).toHaveLength(200);
    galatDari({ TEACHER_PASSWORD: "a".repeat(201) });
  });
  it("menolak kata sandi contoh dari .env.example", () => {
    expect(galatDari({ TEACHER_PASSWORD: KATA_SANDI_CONTOH }).masalah.join()).toContain("TEACHER_PASSWORD");
  });
  it("kata sandi pendek tidak muncul di message maupun daftar masalah", () => {
    const pendek = "RhsPndk8";
    const g = galatDari({ TEACHER_PASSWORD: pendek });
    expect(g.message).not.toContain(pendek);
    expect(JSON.stringify(g.masalah)).not.toContain(pendek);
  });
  it("kata sandi terlalu panjang tidak muncul di galat", () => {
    const panjang = "Zq9" + "x".repeat(250);
    const g = galatDari({ TEACHER_PASSWORD: panjang });
    expect(g.message).not.toContain("Zq9xxx");
    expect(JSON.stringify(g.masalah)).not.toContain("Zq9xxx");
  });
  it("kata sandi valid tidak bocor saat variabel lain salah", () => {
    const g = galatDari({ ...dasar, PORT: "abc" });
    expect(g.message).not.toContain(SANDI);
    expect(JSON.stringify(g.masalah)).not.toContain(SANDI);
  });
  it("nilai variabel lain yang salah juga tidak muncul, hanya namanya", () => {
    const g = galatDari({ ...dasar, PUBLIC_URL: "ftp://rahasia.example", PORT: "99999" });
    expect(g.message).toContain("PUBLIC_URL");
    expect(g.message).toContain("PORT");
    expect(g.message).not.toContain("rahasia.example");
    expect(g.message).not.toContain("99999");
  });
  it("galat bernama GalatKonfigurasi dan merupakan Error", () => {
    const g = galatDari({});
    expect(g).toBeInstanceOf(Error);
    expect(g.name).toBe("GalatKonfigurasi");
  });
});

describe("bacaKonfigurasi - PORT", () => {
  it("menerima 1 dan 65535", () => {
    expect(bacaKonfigurasi({ ...dasar, PORT: "1" }).port).toBe(1);
    expect(bacaKonfigurasi({ ...dasar, PORT: "65535" }).port).toBe(65535);
  });
  it("menolak 0, 65536, negatif, pecahan, dan teks", () => {
    for (const p of ["0", "65536", "-1", "80.5", "abc"]) {
      expect(galatDari({ ...dasar, PORT: p }).masalah.join()).toContain("PORT");
    }
  });
});

describe("bacaKonfigurasi - HOST", () => {
  it("memakai nilai yang diberikan", () => {
    expect(bacaKonfigurasi({ ...dasar, HOST: "0.0.0.0" }).host).toBe("0.0.0.0");
  });
});

describe("bacaKonfigurasi - RETENTION_DAYS", () => {
  it("menerima 1 dan 365", () => {
    expect(bacaKonfigurasi({ ...dasar, RETENTION_DAYS: "1" }).hariRetensi).toBe(1);
    expect(bacaKonfigurasi({ ...dasar, RETENTION_DAYS: "365" }).hariRetensi).toBe(365);
  });
  it("menolak 0, 366, pecahan, dan teks", () => {
    for (const p of ["0", "366", "1.5", "x"]) {
      expect(galatDari({ ...dasar, RETENTION_DAYS: p }).masalah.join()).toContain("RETENTION_DAYS");
    }
  });
});

describe("bacaKonfigurasi - PUBLIC_URL", () => {
  it("menerima https dan http", () => {
    expect(bacaKonfigurasi({ ...dasar, PUBLIC_URL: "https://a.trycloudflare.com" }).urlPublik).toBe(
      "https://a.trycloudflare.com",
    );
    expect(bacaKonfigurasi({ ...dasar, PUBLIC_URL: "http://192.168.1.2:3000" }).urlPublik).toBe(
      "http://192.168.1.2:3000",
    );
  });
  it("membuang garis miring di akhir (satu atau banyak)", () => {
    expect(bacaKonfigurasi({ ...dasar, PUBLIC_URL: "https://a.example.com/" }).urlPublik).toBe("https://a.example.com");
    expect(bacaKonfigurasi({ ...dasar, PUBLIC_URL: "https://a.example.com///" }).urlPublik).toBe("https://a.example.com");
  });
  it("menolak skema selain http(s) dan teks bukan URL", () => {
    for (const u of ["javascript:alert(1)", "ftp://a.com", "file:///x", "bukan url"]) {
      expect(galatDari({ ...dasar, PUBLIC_URL: u }).masalah.join()).toContain("PUBLIC_URL");
    }
  });
});

describe("bacaKonfigurasi - SIMPAN_VIRTUAL dan DB_PATH", () => {
  it("angka 1 menjadi true dan 0 menjadi false", () => {
    expect(bacaKonfigurasi({ ...dasar, SIMPAN_VIRTUAL: "1" }).simpanVirtual).toBe(true);
    expect(bacaKonfigurasi({ ...dasar, SIMPAN_VIRTUAL: "0" }).simpanVirtual).toBe(false);
  });
  it("menolak nilai selain 0/1", () => {
    for (const v of ["true", "2", "yes"]) {
      expect(galatDari({ ...dasar, SIMPAN_VIRTUAL: v }).masalah.join()).toContain("SIMPAN_VIRTUAL");
    }
  });
  it("DB_PATH yang diberikan dipakai apa adanya", () => {
    expect(bacaKonfigurasi({ ...dasar, DB_PATH: "x/y.sqlite" }).lokasiDb).toBe("x/y.sqlite");
  });
});

describe("PROXY_MODE", () => {
  const dasar = { TEACHER_PASSWORD: "kata-sandi-dosen-kuat" };
  it("bawaan cloudflare, dan kosong dianggap tidak diisi", () => {
    expect(bacaKonfigurasi(dasar).proxy).toBe("cloudflare");
    expect(bacaKonfigurasi({ ...dasar, PROXY_MODE: "" }).proxy).toBe("cloudflare");
  });
  it("menerima tailscale", () => {
    expect(bacaKonfigurasi({ ...dasar, PROXY_MODE: "tailscale" }).proxy).toBe("tailscale");
  });
  it("salah ketik ditolak, bukan diam-diam dipakai bawaan", () => {
    expect(() => bacaKonfigurasi({ ...dasar, PROXY_MODE: "tailscal" })).toThrow(/PROXY_MODE/);
  });
});
