import { describe, expect, it } from "vitest";
import {
  ATURAN_TOPIK,
  JENIS_TOPIK_PERANGKAT,
  JENIS_TOPIK_SESI,
  adalahIdValid,
  filterSemuaTopikSesi,
  topikPerangkat,
  topikSesi,
  uraiTopik,
} from "./topik.js";

const SESI = "s4n8w2p6";
const ID = "a8k2m9x0q1";

describe("pembentuk topik", () => {
  it("topikPerangkat menghasilkan string persis sesuai pola", () => {
    expect(topikPerangkat(SESI, ID, "telemetri")).toBe("kelas/s4n8w2p6/perangkat/a8k2m9x0q1/telemetri");
    expect(topikPerangkat(SESI, ID, "status")).toBe("kelas/s4n8w2p6/perangkat/a8k2m9x0q1/status");
    expect(topikPerangkat(SESI, ID, "perintah")).toBe("kelas/s4n8w2p6/perangkat/a8k2m9x0q1/perintah");
  });

  it("topikSesi menghasilkan string persis sesuai pola", () => {
    expect(topikSesi(SESI, "statistik")).toBe("kelas/s4n8w2p6/statistik");
    expect(topikSesi(SESI, "siaran")).toBe("kelas/s4n8w2p6/siaran");
    expect(topikSesi(SESI, "metrik")).toBe("kelas/s4n8w2p6/metrik");
  });

  it("filterSemuaTopikSesi menghasilkan filter dengan # di akhir", () => {
    expect(filterSemuaTopikSesi(SESI)).toBe("kelas/s4n8w2p6/#");
  });
});

describe("validasi ID", () => {
  const rusak: Array<[string, string]> = [
    ["berisi +", "abcd+fgh1"],
    ["berisi #", "abcd#fgh1"],
    ["berisi /", "abcd/fgh1"],
    ["berisi huruf besar", "Abcdefgh1"],
    ["berisi spasi", "abcd efgh"],
    ["berisi karakter non-ASCII", "abcdéfgh1"],
    ["string kosong", ""],
    ["kurang dari 8 karakter", "abcdefg"],
    ["lebih dari 16 karakter", "abcdefghij1234567"],
    ["berisi baris baru di akhir", "abcdefgh\n"],
  ];

  for (const [alasan, id] of rusak) {
    it(`ditolak bila ID ${alasan}`, () => {
      expect(adalahIdValid(id)).toBe(false);
      expect(() => topikPerangkat(SESI, id, "telemetri")).toThrow();
      expect(() => topikPerangkat(id, ID, "telemetri")).toThrow();
      expect(() => topikSesi(id, "statistik")).toThrow();
      expect(() => filterSemuaTopikSesi(id)).toThrow();
    });
  }

  it("batas tepat 8 karakter diterima", () => {
    expect(adalahIdValid("abcdefg1")).toBe(true);
    expect(topikSesi("abcdefg1", "siaran")).toBe("kelas/abcdefg1/siaran");
  });

  it("batas tepat 16 karakter diterima", () => {
    const id16 = "abcdefghij123456";
    expect(id16).toHaveLength(16);
    expect(adalahIdValid(id16)).toBe(true);
    expect(topikSesi(id16, "siaran")).toBe(`kelas/${id16}/siaran`);
  });
});

describe("uraiTopik bolak-balik", () => {
  for (const jenis of JENIS_TOPIK_PERANGKAT) {
    it(`urai(bentuk) mengembalikan data yang sama untuk topik perangkat "${jenis}"`, () => {
      expect(uraiTopik(topikPerangkat(SESI, ID, jenis))).toEqual({ jenis, sesi: SESI, perangkat: ID });
    });
  }

  for (const jenis of JENIS_TOPIK_SESI) {
    it(`urai(bentuk) mengembalikan data yang sama untuk topik sesi "${jenis}"`, () => {
      expect(uraiTopik(topikSesi(SESI, jenis))).toEqual({ jenis, sesi: SESI });
    });
  }
});

describe("uraiTopik menolak topik rusak", () => {
  const kasus: Array<[string, string]> = [
    ["awalan bukan kelas", "ruang/s4n8w2p6/statistik"],
    ["awalan huruf besar", "Kelas/s4n8w2p6/statistik"],
    ["segmen tengah bukan perangkat", "kelas/s4n8w2p6/alat/a8k2m9x0q1/telemetri"],
    ["jenis sesi tak dikenal", "kelas/s4n8w2p6/rahasia"],
    ["jenis perangkat tak dikenal", "kelas/s4n8w2p6/perangkat/a8k2m9x0q1/rahasia"],
    ["wildcard # sebagai filter sesi", "kelas/s4n8w2p6/#"],
    ["wildcard + pada ID sesi", "kelas/+/statistik"],
    ["wildcard + pada ID perangkat", "kelas/s4n8w2p6/perangkat/+/telemetri"],
    ["wildcard + pada jenis", "kelas/s4n8w2p6/perangkat/a8k2m9x0q1/+"],
    ["wildcard # pada jenis perangkat", "kelas/s4n8w2p6/perangkat/a8k2m9x0q1/#"],
    ["terlalu sedikit segmen", "kelas/s4n8w2p6"],
    ["hanya satu segmen", "kelas"],
    ["4 segmen", "kelas/s4n8w2p6/perangkat/a8k2m9x0q1"],
    ["6 segmen", "kelas/s4n8w2p6/perangkat/a8k2m9x0q1/telemetri/extra"],
    ["garis miring di akhir (sesi)", "kelas/s4n8w2p6/statistik/"],
    ["garis miring di akhir (perangkat)", "kelas/s4n8w2p6/perangkat/a8k2m9x0q1/telemetri/"],
    ["garis miring di awal", "/kelas/s4n8w2p6/statistik"],
    ["string kosong", ""],
    ["ID sesi terlalu pendek", "kelas/abc/statistik"],
    ["ID sesi berhuruf besar", "kelas/S4N8W2P6/statistik"],
    ["ID perangkat terlalu pendek", "kelas/s4n8w2p6/perangkat/abc/telemetri"],
    ["ID perangkat terlalu panjang", "kelas/s4n8w2p6/perangkat/abcdefghij1234567/telemetri"],
    ["ID sesi kosong", "kelas//statistik"],
    ["ID perangkat kosong", "kelas/s4n8w2p6/perangkat//telemetri"],
    ["topik perangkat diberi jenis sesi (siaran)", "kelas/s4n8w2p6/perangkat/a8k2m9x0q1/siaran"],
    ["topik perangkat diberi jenis sesi (statistik)", "kelas/s4n8w2p6/perangkat/a8k2m9x0q1/statistik"],
    ["topik perangkat diberi jenis sesi (metrik)", "kelas/s4n8w2p6/perangkat/a8k2m9x0q1/metrik"],
    ["topik sesi diberi jenis perangkat (telemetri)", "kelas/s4n8w2p6/telemetri"],
    ["topik sesi diberi jenis perangkat (status)", "kelas/s4n8w2p6/status"],
    ["topik sesi diberi jenis perangkat (perintah)", "kelas/s4n8w2p6/perintah"],
  ];

  for (const [alasan, topik] of kasus) {
    it(`mengembalikan null untuk ${alasan}`, () => {
      expect(uraiTopik(topik)).toBeNull();
    });
  }
});

describe("ATURAN_TOPIK", () => {
  it("telemetri QoS 0 dan tidak retained", () => {
    expect(ATURAN_TOPIK.telemetri).toEqual({ qos: 0, retain: false });
  });

  it("status, perintah, dan siaran QoS 1 dan tidak retained", () => {
    expect(ATURAN_TOPIK.status).toEqual({ qos: 1, retain: false });
    expect(ATURAN_TOPIK.perintah).toEqual({ qos: 1, retain: false });
    expect(ATURAN_TOPIK.siaran).toEqual({ qos: 1, retain: false });
  });

  it("statistik dan metrik QoS 0 dan retained", () => {
    expect(ATURAN_TOPIK.statistik).toEqual({ qos: 0, retain: true });
    expect(ATURAN_TOPIK.metrik).toEqual({ qos: 0, retain: true });
  });

  it("setiap jenis topik punya aturan, tidak lebih dan tidak kurang", () => {
    expect(Object.keys(ATURAN_TOPIK).sort()).toEqual(
      [...JENIS_TOPIK_PERANGKAT, ...JENIS_TOPIK_SESI].sort(),
    );
  });
});

describe("jenis topik dicek saat berjalan (review 2.9)", () => {
  const rusak = ["#", "+", "x/../#", "constructor", "__proto__", ""];

  it.each(rusak)("topikPerangkat melempar Error untuk jenis %j", (j) => {
    expect(() => topikPerangkat(SESI, ID, j as any)).toThrow(Error);
  });

  it.each(rusak)("topikSesi melempar Error untuk jenis %j", (j) => {
    expect(() => topikSesi(SESI, j as any)).toThrow(Error);
  });

  it("jenis sesi dipakai di topik perangkat, dan sebaliknya, ditolak", () => {
    expect(() => topikPerangkat(SESI, ID, "statistik" as any)).toThrow();
    expect(() => topikSesi(SESI, "telemetri" as any)).toThrow();
  });

  it("pesan galat tidak memuat nilai masukan", () => {
    const masukan = "rahasia-xyz/../#";
    for (const f of [() => topikPerangkat(SESI, ID, masukan as any), () => topikSesi(SESI, masukan as any)]) {
      expect(f).toThrow();
      try {
        f();
      } catch (e) {
        expect((e as Error).message).not.toContain("rahasia-xyz");
        expect((e as Error).message).not.toContain("#");
      }
    }
  });

  it("jenis sah tetap diterima", () => {
    for (const j of JENIS_TOPIK_PERANGKAT) expect(() => topikPerangkat(SESI, ID, j)).not.toThrow();
    for (const j of JENIS_TOPIK_SESI) expect(() => topikSesi(SESI, j)).not.toThrow();
  });
});
