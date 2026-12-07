import { describe, expect, it, vi } from "vitest";
import { cekNama, kerangkaNama, mengandungKataKasar, namaTampakVirtual, pilihNamaUnik } from "./nama.js";
import { KATA_KASAR_SUBSTRING, KATA_KASAR_UTUH } from "./kata-kasar.js";

describe("kerangkaNama: nama yang tampak sama disatukan", () => {
  it("variasi tampilan 'Budi' semuanya menjadi 'budi'", () => {
    for (const n of ["Budi", "Budı", "ʙudi", "Búdi", "BUDI", "Ｂｕｄｉ", "  Budi  "]) {
      expect(kerangkaNama(n)).toBe("budi");
    }
  });
  it("I kapital, l kecil, dan 1 disamakan", () => {
    expect(kerangkaNama("BUDI")).toBe(kerangkaNama("Budl"));
    expect(kerangkaNama("Budi")).toBe(kerangkaNama("Bud1"));
    expect(kerangkaNama("Ali")).toBe(kerangkaNama("AII"));
  });
  it("O kapital dan angka 0 disamakan", () => {
    expect(kerangkaNama("Rokhmat")).toBe(kerangkaNama("R0khmat"));
    expect(kerangkaNama("DONI")).toBe(kerangkaNama("D0ni"));
  });
  it("'rn' disamakan dengan 'm', 'vv' dengan 'w'", () => {
    expect(kerangkaNama("Maya")).toBe(kerangkaNama("Rnaya"));
    expect(kerangkaNama("Wawan")).toBe(kerangkaNama("Vvavvan"));
  });
  // Review 3.2 (T3): spasi dan tanda - _ . dibuang seluruhnya dari kerangka.
  it("spasi dan tanda - _ . dibuang", () => {
    for (const n of ["Budi.", "Budi_", "B.udi", "Bu-di", "B u d i"]) {
      expect(kerangkaNama(n), n).toBe("budi");
    }
    expect(kerangkaNama("Budi    Santoso")).toBe("budisantoso");
    expect(kerangkaNama("\tBudi \n Santoso ")).toBe("budisantoso");
  });
  it("nama berbeda tetap berbeda", () => {
    expect(kerangkaNama("Budi")).not.toBe(kerangkaNama("Budo"));
    expect(kerangkaNama("Budi")).not.toBe(kerangkaNama("Bud"));
    expect(kerangkaNama("Ani")).not.toBe(kerangkaNama("Ana"));
    expect(kerangkaNama("Budi Santoso")).not.toBe(kerangkaNama("Budi Susanto"));
  });
  it("string kosong menghasilkan string kosong", () => {
    expect(kerangkaNama("")).toBe("");
  });
});

describe("mengandungKataKasar: menangkap yang kasar", () => {
  const harusTertangkap = [
    "k0nt01",
    "KONTOI",
    "budikontol",
    "k.o.n.t.o.l",
    "anjiiing",
    "a s u",
    "Budi Asu",
    "b1tch",
    "Asu",
    "ASU",
    "4nj1ng",
    "f_u_c_k",
    "Sh1t",
    "Budi-Tai",
  ];
  for (const n of harusTertangkap) {
    it(`menangkap "${n}"`, () => {
      expect(mengandungKataKasar(n)).toBe(true);
    });
  }
});

describe("mengandungKataKasar: tidak salah tangkap nama wajar", () => {
  const wajar = [
    "Pasundan", "Kasur", "Basuki", "Sasuke", "Taufik", "Lilis", "Ilham", "Dewi Kasih",
    "Analisa", "Cokro", "Scunthorpe", "Grape", "Tasya", "Asuka",
    "Budi", "Siti Aminah", "Agus", "Putri", "Bagus Santoso", "Rizky", "Dimas",
  ];
  for (const n of wajar) {
    it(`tidak menangkap "${n}"`, () => {
      expect(mengandungKataKasar(n)).toBe(false);
    });
  }
});

describe("daftar kata kasar lengkap", () => {
  it("setiap kata SUBSTRING tertangkap, sendirian maupun tertanam", () => {
    for (const k of KATA_KASAR_SUBSTRING) {
      expect(mengandungKataKasar(k), k).toBe(true);
      expect(mengandungKataKasar(`budi${k}`), `budi${k}`).toBe(true);
    }
  });
  it("setiap kata UTUH tertangkap sendirian dan sebagai satu kata di dalam nama", () => {
    for (const k of KATA_KASAR_UTUH) {
      expect(mengandungKataKasar(k), k).toBe(true);
      expect(mengandungKataKasar(`Budi ${k}`), `Budi ${k}`).toBe(true);
    }
  });
});

describe("cekNama", () => {
  it("nama wajar: ok dengan kerangkanya", () => {
    expect(cekNama("Budi")).toEqual({ ok: true, kerangka: "budi" });
    expect(cekNama("BÚDI")).toEqual({ ok: true, kerangka: "budi" });
  });
  it("nama kasar: ditolak dengan alasan nama_tidak_pantas", () => {
    expect(cekNama("k0nt0l")).toEqual({ ok: false, alasan: "nama_tidak_pantas" });
    expect(cekNama("Budi Asu")).toEqual({ ok: false, alasan: "nama_tidak_pantas" });
  });
});

// Review keamanan 3.9a, R1: nama yang tampak seperti perangkat virtual dicadangkan untuk simulator.
describe("namaTampakVirtual / cekNama: nama sim-NNNN dicadangkan (3.9a, R1)", () => {
  it.each(["sim-0001", "Sim-0007", "SIM 7", "sim_12", "sim.0001", "S1m-0007", "sim-OO07", "sirn-0001", "Sím-0001", "sim9", "sim-OOOl", "SIM-OOOI", "Sim OOI", "sim.oo1", "Simo 2", "Sirno 7"])(
    "%j ditolak sebagai nama_tidak_pantas",
    (n) => {
      expect(namaTampakVirtual(n)).toBe(true);
      expect(cekNama(n)).toEqual({ ok: false, alasan: "nama_tidak_pantas" });
    },
  );

  it.each(["Simon", "Simo", "Simi", "Simoo", "SimOOOl", "Sim", "Simba", "Sim 7a", "Asim 7", "sim-007x", "Sim Budi 2", "Rina2"])("%j tetap boleh", (n) => {
    expect(namaTampakVirtual(n)).toBe(false);
    expect(cekNama(n).ok).toBe(true);
  });

  it("nama buatan server (namaVirtual) selalu dikenali sebagai nama virtual", () => {
    for (const n of [1, 7, 10, 999, 3000]) expect(namaTampakVirtual(`sim-${String(n).padStart(4, "0")}`)).toBe(true);
  });

  it("join: 'Sim' yang sudah dipakai tidak diberi akhiran 'Sim2' (akhiran membuatnya tampak virtual)", () => {
    expect(pilihNamaUnik("Sim", (k) => k === kerangkaNama("Sim"))).toEqual({ ok: false, alasan: "nama_dipakai" });
  });
});

// Review 3.2 T3: pemisah dibuang seluruhnya dari kerangka; huruf ĸ ŧ þ dipetakan.
describe("kerangkaNama: pemisah dan huruf khusus (review 3.2 T3)", () => {
  it("Budi, Budi., Budi_, B.udi, Bu-di, 'B u d i' berkerangka sama", () => {
    for (const n of ["Budi", "Budi.", "Budi_", "B.udi", "Bu-di", "B u d i"]) {
      expect(kerangkaNama(n), n).toBe("budi");
    }
  });
  it("ĸ menjadi k, ŧ menjadi t, þ menjadi p", () => {
    expect(kerangkaNama("ĸ")).toBe("k");
    expect(kerangkaNama("ŧ")).toBe("t");
    expect(kerangkaNama("þ")).toBe("p");
  });
});

// Review 3.2 T5: kata kasar dengan ejaan singkat, leetspeak, atau dieja per huruf harus tertangkap.
describe("mengandungKataKasar: regresi review 3.2 T5", () => {
  const harusTertangkap = [
    "Budi a.s.u", "Si b-a-b-i", "1TI1", "co1i", "kntl", "anjg", "ajg", "bgst", "ngentod",
    "jembud", "bangsad", "anjeng", "goblk", "fvck", "phuck", "pantek", "bullshit", "Shit",
    "Budi Shit",
  ];
  for (const n of harusTertangkap) {
    it(`menangkap "${n}"`, () => expect(mengandungKataKasar(n)).toBe(true));
  }
});

// Review 3.2 T6: saringan per kata tidak boleh salah tangkap nama wajar.
describe("mengandungKataKasar: tidak salah tangkap (review 3.2 T6)", () => {
  const wajar = [
    "Pepe Kurnia", "Meme Kartika", "Asep Enis", "Melon Teguh", "Hiroshi Takeda", "Ashita",
    "Yoshito", "Shita", "Cok", "Cok Gede",
    // tambahan: nama Bali, Batak, Jawa, Tionghoa-Indonesia, dan lainnya
    "Wayan Sudarsana", "Ketut Arya", "Komang Ayu", "Nyoman Sari", "Gede Putra", "Cokorda Raka",
    "Anak Agung", "Made Dwi", "Putu Ayu", "Ni Luh Sekar",
    "Horas Siregar", "Sitorus", "Hutapea", "Parlindungan", "Nainggolan", "Butar Butar",
    "Sutrisno", "Slamet Riyadi", "Wulandari", "Tri Wahyuni", "Bambang", "Joko Susilo",
    "Hendra Wijaya", "Kevin Tan", "Lie Mei Ling", "Tjandra", "Budianto Lim", "Amelia Chen",
    "Sasmita", "Agung Pratama", "Titi Kamal", "Tito", "Dita Anggraini", "Pandu", "Kontawan",
    "Dwi Analis", "Ayu Titis",
  ];
  for (const n of wajar) {
    it(`tidak menangkap "${n}"`, () => expect(mengandungKataKasar(n)).toBe(false));
  }
});

// Review ulang 3.2 S1: kata kasar yang dipotong menjadi 2–3 kata tetap tertangkap.
describe("mengandungKataKasar: kata kasar dipotong (review ulang 3.2 S1)", () => {
  const dipotong = [
    "Kon-tol", "Kon tol", "K.ontol", "Anj ing", "a su", "as.u", "Ngen.tot", "ko.nt.ol",
    "Bang sat", "Me.mek", "f.uck", "Fu ck", "Lon te", "Bi tch", "Budi As u", "Ass hole",
  ];
  for (const n of dipotong) {
    it(`menangkap "${n}"`, () => expect(mengandungKataKasar(n)).toBe(true));
  }
});

// Review ulang 3.2 R1: i/l tidak dilebur sebelum huruf berulang diringkas.
describe("mengandungKataKasar: tidak salah tangkap (review ulang 3.2 R1)", () => {
  for (const n of ["Dido", "Didot", "Iti", "Itti", "Col", "Siti Dido"]) {
    it(`tidak menangkap "${n}"`, () => expect(mengandungKataKasar(n)).toBe(false));
  }
});

describe("pilihNamaUnik", () => {
  const pakai = (...nama: string[]) => {
    const dipakai = new Set(nama.map(kerangkaNama));
    return (k: string) => dipakai.has(k);
  };

  it("nama yang belum dipakai dipakai apa adanya", () => {
    expect(pilihNamaUnik("Rina", pakai())).toEqual({ ok: true, nama: "Rina", kerangka: "rina" });
  });

  it("nama bentrok diberi akhiran 2, lalu 3", () => {
    expect(pilihNamaUnik("Rina", pakai("Rina"))).toMatchObject({ ok: true, nama: "Rina2" });
    expect(pilihNamaUnik("Rina", pakai("Rina", "Rina2"))).toMatchObject({ ok: true, nama: "Rina3" });
  });

  it("nama yang tampak sama (huruf besar, aksen) dianggap bentrok", () => {
    expect(pilihNamaUnik("RINA", pakai("Rina"))).toMatchObject({ ok: true, nama: "RINA2" });
    expect(pilihNamaUnik("Rína", pakai("Rina"))).toMatchObject({ ok: true, nama: "Rína2" });
  });

  it("nama berkata kasar ditolak tanpa mencoba akhiran", () => {
    const dipakai = vi.fn(() => true);
    expect(pilihNamaUnik("Anjing", dipakai)).toEqual({ ok: false, alasan: "nama_tidak_pantas" });
    expect(dipakai).not.toHaveBeenCalled();
  });

  it("akhiran yang membentuk kata kasar dilewati", () => {
    // calon dicek ulang lewat cekNama; di sini hanya memastikan hasil selalu lolos cekNama
    const h = pilihNamaUnik("Budi", pakai("Budi"));
    expect(h.ok && cekNama(h.nama).ok).toBe(true);
  });

  it("nama berisi 4 angka: akhiran membuat 5 angka sehingga dilewati -> nama_dipakai", () => {
    expect(pilihNamaUnik("Rina1234", pakai("Rina1234"))).toEqual({ ok: false, alasan: "nama_dipakai" });
  });

  it("nama berisi 3 angka: akhiran satu digit masih sah", () => {
    expect(pilihNamaUnik("Rina123", pakai("Rina123"))).toMatchObject({ ok: true, nama: "Rina1232" });
  });

  it("nama 20 karakter dipotong agar nama + akhiran tetap 20 karakter", () => {
    const dasar = "Abcdefghijklmnopqrst";
    const h = pilihNamaUnik(dasar, pakai(dasar));
    expect(h).toMatchObject({ ok: true, nama: "Abcdefghijklmnopqrs2" });
  });

  it("akhiran dua digit memotong dua karakter", () => {
    const dasar = "Abcdefghijklmnopqrst";
    const dipakai = new Set([dasar, ...Array.from({ length: 8 }, (_, i) => `Abcdefghijklmnopqrs${i + 2}`)].map(kerangkaNama));
    expect(pilihNamaUnik(dasar, (k) => dipakai.has(k))).toMatchObject({ ok: true, nama: "Abcdefghijklmnopqr10" });
  });

  it("spasi di ujung hasil potongan dibuang", () => {
    const h = pilihNamaUnik("Abcdefghijklmnopqr s", pakai("Abcdefghijklmnopqr s"));
    expect(h).toMatchObject({ ok: true, nama: "Abcdefghijklmnopqr2" });
  });

  it("semua akhiran 2..99 dipakai -> nama_dipakai", () => {
    expect(pilihNamaUnik("Rina", () => true)).toEqual({ ok: false, alasan: "nama_dipakai" });
  });

  it("akhiran 99 masih dicoba, 100 tidak", () => {
    const dipakai = new Set(["Rina", ...Array.from({ length: 97 }, (_, i) => `Rina${i + 2}`)].map(kerangkaNama));
    expect(pilihNamaUnik("Rina", (k) => dipakai.has(k))).toMatchObject({ ok: true, nama: "Rina99" });
  });
});
