import { describe, expect, it, vi } from "vitest";
import { bukaBasisData } from "../db/basisdata.js";
import { buatRepositori, type BarisEkspor, type BarisJendela } from "../db/repositori.js";
import { aliranDiawasi, BATAS_MACET_EKSPOR_MS, barisCsv, buatLabel, JUDUL_CSV, KOLOM_EKSPOR, potonganCsv, selCsv } from "./ekspor.js";

const AWAL = 1_764_480_000_000;

const barisUji = (o: Partial<BarisEkspor> = {}): BarisEkspor => ({
  id: 1, perangkat_id: "hpbudi000001", diterima_pada: AWAL + 1500, seq: 7, aktivitas: "jalan",
  keyakinan: 0.875, langkah: 4, lompatan: 0, mag_rata: 9.81, mag_std: 1.25, frek_dominan: 2,
  puncak_g: 1.5, min_g: -0.25, bytes_mentah: 3000, bytes_terkirim: 300, latensi_ms: 50, ...o,
});

describe("buatLabel", () => {
  const daftar = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `id${i}`, jenis: i % 2 ? "virtual" : "hp" }));

  it("label p01…pNN unik, jenis ikut, semua perangkat mendapat label", () => {
    const m = buatLabel(daftar(5));
    expect([...m.values()].map((v) => v.label).sort()).toEqual(["p01", "p02", "p03", "p04", "p05"]);
    expect(m.get("id1")?.jenis).toBe("virtual");
    expect(m.get("id0")?.jenis).toBe("hp");
  });

  it("lebar label mengikuti jumlah perangkat (Q2)", () => {
    expect(buatLabel(daftar(1)).get("id0")?.label).toBe("p01");
    const seratus = [...buatLabel(daftar(100)).values()].map((v) => v.label).sort();
    expect(seratus[0]).toBe("p001");
    expect(seratus[99]).toBe("p100");
    expect(buatLabel(daftar(1000)).size).toBe(1000);
    expect([...buatLabel(daftar(1000)).values()].every((v) => v.label.length === 5)).toBe(true);
  });

  it("urutan diacak dengan sumber acak yang diberikan (Fisher–Yates)", () => {
    // acak selalu 0 → setiap elemen ditukar dengan indeks 0: [a,b,c] → [b,c,a]
    const m = buatLabel(daftar(3), () => 0);
    expect(m.get("id1")?.label).toBe("p01");
    expect(m.get("id2")?.label).toBe("p02");
    expect(m.get("id0")?.label).toBe("p03");
    // acak = i (tidak menukar) → urutan asli
    const asli = buatLabel(daftar(3), (n) => n - 1);
    expect(asli.get("id0")?.label).toBe("p01");
  });

  it("dua ekspor memberi label berbeda (crypto.randomInt)", () => {
    const d = daftar(30);
    const a = buatLabel(d);
    const b = buatLabel(d);
    expect(d.some((p) => a.get(p.id)?.label !== b.get(p.id)?.label)).toBe(true);
  });

  it("daftar kosong → peta kosong", () => {
    expect(buatLabel([]).size).toBe(0);
  });
});

describe("selCsv dan barisCsv (RFC 4180)", () => {
  it("sel biasa apa adanya; koma, kutip, baris baru diapit kutip; null kosong", () => {
    expect(selCsv("jalan")).toBe("jalan");
    expect(selCsv(-0.25)).toBe("-0.25");
    expect(selCsv(null)).toBe("");
    expect(selCsv('a,b')).toBe('"a,b"');
    expect(selCsv('a"b')).toBe('"a""b"');
    expect(selCsv("a\nb")).toBe('"a\nb"');
    expect(selCsv("a\rb")).toBe('"a\rb"');
  });

  it("judul = 16 kolom yang disetujui, diakhiri CRLF", () => {
    expect(JUDUL_CSV).toBe(KOLOM_EKSPOR.join(",") + "\r\n");
    expect(KOLOM_EKSPOR).toHaveLength(16);
    expect(JUDUL_CSV).not.toMatch(/nama|baterai|platform|ts_perangkat|diterima/);
  });

  it("satu baris: label, jenis, t_detik 3 desimal relatif awal sesi, latensi null → kosong", () => {
    const p = { label: "p07", jenis: "hp" };
    expect(barisCsv(barisUji(), p, AWAL)).toBe(
      "p07,hp,1.500,7,jalan,0.875,4,0,9.81,1.25,2,1.5,-0.25,3000,300,50\r\n",
    );
    expect(barisCsv(barisUji({ latensi_ms: null, diterima_pada: AWAL + 125_347 }), p, AWAL)).toBe(
      "p07,hp,125.347,7,jalan,0.875,4,0,9.81,1.25,2,1.5,-0.25,3000,300,\r\n",
    );
  });

  it("jam mundur: t_detik tidak negatif", () => {
    expect(barisCsv(barisUji({ diterima_pada: AWAL - 5000 }), { label: "p01", jenis: "hp" }, AWAL)).toMatch(/^p01,hp,0\.000,/);
  });
});

// ---------------------------------------------------------------------------
// Repositori + potongan

function siapkanDb() {
  const repo = buatRepositori(bukaBasisData(":memory:"));
  repo.buatSesi({ id: "sesiuji00001", kode: "ABCDEF", judul: "Uji", dibuat_pada: AWAL });
  const hp = (id: string, nama: string) =>
    repo.tambahPerangkat({
      id, sesi_id: "sesiuji00001", nama_panggilan: nama, jenis: "hp", platform: "android",
      token_hash: "x".repeat(64), bergabung_pada: AWAL,
    });
  let seq = 0;
  const jendela = (perangkat: string, diterima: number, sesi = "sesiuji00001"): BarisJendela => ({
    sesi_id: sesi, perangkat_id: perangkat, seq: ++seq, ts_perangkat: 1, diterima_pada: diterima,
    aktivitas: "jalan", keyakinan: 0.9, langkah: 4, lompatan: 0, mag_rata: 10, mag_std: 1,
    frek_dominan: 2, puncak_g: 1.5, min_g: 0.6, baterai: 0.8, bytes_mentah: 3000, bytes_terkirim: 300,
    latensi_ms: 50,
  });
  return { repo, hp, jendela };
}

async function kumpulkan(g: AsyncGenerator<string>): Promise<string[]> {
  const hasil: string[] = [];
  for await (const t of g) hasil.push(t);
  return hasil;
}

describe("repo.fotoEkspor dan repo.potonganEkspor", () => {
  it("foto: hanya perangkat belum dicabut yang punya data; batas id = id terbesar", () => {
    const { repo, hp, jendela } = siapkanDb();
    hp("hpbudi000001", "Budi");
    hp("hprina000001", "Rina");
    hp("hpkosong0001", "Kosong");
    repo.sisipkanBanyakJendela([jendela("hpbudi000001", AWAL + 1000), jendela("hprina000001", AWAL + 2000)]);
    repo.cabutPerangkat("hprina000001", AWAL + 3000);
    const foto = repo.fotoEkspor("sesiuji00001");
    expect(foto.perangkat).toEqual([{ id: "hpbudi000001", jenis: "hp" }]);
    expect(foto.maks).toBe(2);
  });

  it("foto pada DB kosong: maks 0, tanpa perangkat", () => {
    const { repo } = siapkanDb();
    expect(repo.fotoEkspor("sesiuji00001")).toEqual({ maks: 0, perangkat: [] });
  });

  it("potongan: urut waktu server lalu id, lanjut sesudah posisi, hanya sesi ini dan id ≤ maks", () => {
    const { repo, hp, jendela } = siapkanDb();
    hp("hpbudi000001", "Budi");
    repo.akhiriSesi("sesiuji00001", AWAL + 1); // satu sesi aktif (migrasi 004)
    repo.buatSesi({ id: "sesilain0001", kode: "GHJKMN", judul: "Lain", dibuat_pada: AWAL });
    repo.tambahPerangkat({
      id: "hplain000001", sesi_id: "sesilain0001", nama_panggilan: "Lain", jenis: "hp",
      platform: "ios", token_hash: "x".repeat(64), bergabung_pada: AWAL,
    });
    // id 1..4; waktu tidak urut id, dua jendela berwaktu sama
    repo.sisipkanBanyakJendela([
      jendela("hpbudi000001", AWAL + 3000),
      jendela("hpbudi000001", AWAL + 1000),
      jendela("hplain000001", AWAL + 1000, "sesilain0001"),
      jendela("hpbudi000001", AWAL + 1000),
    ]);
    const semua = repo.potonganEkspor("sesiuji00001", 4, { t: Number.MIN_SAFE_INTEGER, id: 0 }, 100);
    expect(semua.map((b) => b.id)).toEqual([2, 4, 1]);
    expect(Object.keys(semua[0]!)).not.toContain("baterai");
    expect(Object.keys(semua[0]!)).not.toContain("ts_perangkat");
    expect(repo.potonganEkspor("sesiuji00001", 4, { t: AWAL + 1000, id: 2 }, 100).map((b) => b.id)).toEqual([4, 1]);
    expect(repo.potonganEkspor("sesiuji00001", 4, { t: AWAL + 1000, id: 4 }, 100).map((b) => b.id)).toEqual([1]);
    expect(repo.potonganEkspor("sesiuji00001", 1, { t: Number.MIN_SAFE_INTEGER, id: 0 }, 100).map((b) => b.id)).toEqual([1]);
    expect(repo.potonganEkspor("sesiuji00001", 4, { t: Number.MIN_SAFE_INTEGER, id: 0 }, 2).map((b) => b.id)).toEqual([2, 4]);
  });

  it("potongan memakai indeks sesi-waktu tanpa pengurutan tambahan", () => {
    const db = bukaBasisData(":memory:");
    const rencana = db
      .prepare(
        `EXPLAIN QUERY PLAN SELECT j.id FROM jendela_aktivitas j
         WHERE j.sesi_id = 's' AND j.diterima_pada >= 0 AND (j.diterima_pada > 0 OR j.id > 0) AND j.id <= 9
         ORDER BY j.diterima_pada, j.id LIMIT 10`,
      )
      .all() as { detail: string }[];
    const teks = rencana.map((r) => r.detail).join(" | ");
    expect(teks).toMatch(/idx_jendela_sesi_waktu/);
    expect(teks).not.toMatch(/TEMP B-TREE/);
  });
});

describe("potonganCsv", () => {
  it("judul dulu, lalu potongan; berhenti saat potongan tidak penuh; jeda di antara potongan", async () => {
    const { repo, hp, jendela } = siapkanDb();
    hp("hpbudi000001", "Budi");
    repo.sisipkanBanyakJendela(Array.from({ length: 5 }, (_, i) => jendela("hpbudi000001", AWAL + i * 1000)));
    const foto = repo.fotoEkspor("sesiuji00001");
    const jeda = vi.fn(async () => {});
    const panggil = vi.spyOn(repo, "potonganEkspor");
    const bagian = await kumpulkan(
      potonganCsv({ repo, sesiId: "sesiuji00001", mulaiSesi: AWAL, maks: foto.maks, label: buatLabel(foto.perangkat), ukuran: 2, jeda }),
    );
    expect(bagian[0]).toBe(JUDUL_CSV);
    expect(bagian.slice(1).map((t) => t.split("\r\n").length - 1)).toEqual([2, 2, 1]);
    expect(panggil).toHaveBeenCalledTimes(3);
    expect(jeda).toHaveBeenCalledTimes(3);
    const t = bagian.join("").trim().split("\r\n").slice(1).map((l) => l.split(",")[2]);
    expect(t).toEqual(["0.000", "1.000", "2.000", "3.000", "4.000"]);
  });

  it("jumlah baris kelipatan ukuran: satu potongan kosong terakhir, tanpa teks kosong", async () => {
    const { repo, hp, jendela } = siapkanDb();
    hp("hpbudi000001", "Budi");
    repo.sisipkanBanyakJendela(Array.from({ length: 4 }, (_, i) => jendela("hpbudi000001", AWAL + i)));
    const foto = repo.fotoEkspor("sesiuji00001");
    const bagian = await kumpulkan(
      potonganCsv({ repo, sesiId: "sesiuji00001", mulaiSesi: AWAL, maks: foto.maks, label: buatLabel(foto.perangkat), ukuran: 2, jeda: async () => {} }),
    );
    expect(bagian).toHaveLength(3);
    expect(bagian.every((b) => b.length > 0)).toBe(true);
  });

  it("jendela perangkat tanpa label dilewati, tetapi potongan tetap berlanjut", async () => {
    const { repo, hp, jendela } = siapkanDb();
    hp("hpbudi000001", "Budi");
    hp("hprina000001", "Rina");
    repo.sisipkanBanyakJendela([
      jendela("hprina000001", AWAL + 1),
      jendela("hprina000001", AWAL + 2),
      jendela("hpbudi000001", AWAL + 3),
    ]);
    const label = buatLabel([{ id: "hpbudi000001", jenis: "hp" }]);
    const isi = (await kumpulkan(
      potonganCsv({ repo, sesiId: "sesiuji00001", mulaiSesi: AWAL, maks: 3, label, ukuran: 2, jeda: async () => {} }),
    )).join("");
    expect(isi.trim().split("\r\n")).toHaveLength(2);
    expect(isi).toMatch(/\r\np01,hp,0\.003,/);
  });

  it("bawaan: jeda memakai setImmediate (giliran I/O antar potongan)", async () => {
    const { repo, hp, jendela } = siapkanDb();
    hp("hpbudi000001", "Budi");
    repo.sisipkanBanyakJendela(Array.from({ length: 3 }, (_, i) => jendela("hpbudi000001", AWAL + i)));
    const foto = repo.fotoEkspor("sesiuji00001");
    const urutan: string[] = [];
    const g = potonganCsv({ repo, sesiId: "sesiuji00001", mulaiSesi: AWAL, maks: foto.maks, label: buatLabel(foto.perangkat), ukuran: 1 });
    await g.next(); // judul
    setImmediate(() => urutan.push("immediate"));
    await g.next();
    urutan.push("potongan");
    expect(urutan).toEqual(["immediate", "potongan"]);
  });
});

// ---------------------------------------------------------------------------
// Celah tambahan (QA): batas potongan, waktu sama, galat, bentuk angka

describe("potonganCsv: batas potongan dan waktu sama", () => {
  const jalankan = async (n: number, ukuran: number, waktu: (i: number) => number) => {
    const { repo, hp, jendela } = siapkanDb();
    hp("hpbudi000001", "Budi");
    repo.sisipkanBanyakJendela(Array.from({ length: n }, (_, i) => jendela("hpbudi000001", waktu(i))));
    const foto = repo.fotoEkspor("sesiuji00001");
    const bagian = await kumpulkan(
      potonganCsv({ repo, sesiId: "sesiuji00001", mulaiSesi: AWAL, maks: foto.maks, label: buatLabel(foto.perangkat), ukuran, jeda: async () => {} }),
    );
    const seq = bagian.slice(1).join("").trim().split("\r\n").filter(Boolean).map((l) => Number(l.split(",")[3]));
    return { bagian, seq };
  };

  it("semua baris berwaktu sama dan melewati batas potongan: tidak ada baris hilang atau ganda", async () => {
    const { seq } = await jalankan(7, 3, () => AWAL + 1000);
    expect(seq).toHaveLength(7);
    expect(new Set(seq).size).toBe(7);
  });

  it("waktu sama tepat di batas potongan: baris sesudah batas tetap ikut sekali", async () => {
    // waktu: 0,1,1 | 1,1,2 (ukuran 3): batas jatuh di tengah kelompok waktu yang sama
    const waktu = [0, 1, 1, 1, 1, 2];
    const { seq } = await jalankan(6, 3, (i) => AWAL + waktu[i]! * 1000);
    expect(seq).toHaveLength(6);
    expect(new Set(seq).size).toBe(6);
  });

  it("ukuran potongan 1 dengan waktu sama: semua baris ikut, urut id", async () => {
    const { seq } = await jalankan(4, 1, () => AWAL);
    expect(seq).toHaveLength(4);
    expect(seq).toEqual([...seq].sort((a, b) => a - b));
  });

  it("jumlah baris tepat kelipatan ukuran (3 x 2): 6 baris, tanpa teks kosong", async () => {
    const { seq, bagian } = await jalankan(6, 2, (i) => AWAL + i);
    expect(seq).toHaveLength(6);
    expect(bagian.every((b) => b.length > 0)).toBe(true);
  });

  it("jeda dipanggil sebelum setiap query, termasuk sebelum potongan pertama", async () => {
    const { repo, hp } = siapkanDb();
    hp("hpbudi000001", "Budi");
    const urutan: string[] = [];
    const palsu = {
      ambilSesi: repo.ambilSesi,
      potonganEkspor: (...a: Parameters<typeof repo.potonganEkspor>) => {
        urutan.push("query");
        return repo.potonganEkspor(...a);
      },
    };
    await kumpulkan(
      potonganCsv({ repo: palsu, sesiId: "sesiuji00001", mulaiSesi: AWAL, maks: 0, label: new Map(), jeda: async () => { urutan.push("jeda"); } }),
    );
    expect(urutan).toEqual(["jeda", "query"]);
  });
});

describe("potonganCsv: galat dan sesi berubah di tengah ekspor", () => {
  it("galat DB di potongan kedua: baris potongan pertama sudah keluar, lalu generator melempar galat", async () => {
    const { repo, hp, jendela } = siapkanDb();
    hp("hpbudi000001", "Budi");
    repo.sisipkanBanyakJendela(Array.from({ length: 5 }, (_, i) => jendela("hpbudi000001", AWAL + i)));
    const foto = repo.fotoEkspor("sesiuji00001");
    let panggilan = 0;
    const rusak = {
      ambilSesi: repo.ambilSesi,
      potonganEkspor: (...a: Parameters<typeof repo.potonganEkspor>) => {
        if (++panggilan === 2) throw new Error("disk rusak");
        return repo.potonganEkspor(...a);
      },
    };
    const g = potonganCsv({ repo: rusak, sesiId: "sesiuji00001", mulaiSesi: AWAL, maks: foto.maks, label: buatLabel(foto.perangkat), ukuran: 2, jeda: async () => {} });
    const keluar: string[] = [];
    await expect(
      (async () => {
        for await (const t of g) keluar.push(t);
      })(),
    ).rejects.toThrow("disk rusak");
    expect(keluar).toHaveLength(2); // judul + potongan pertama
  });

  it("sesi dihapus di tengah ekspor: data yang sudah terkirim tetap, lalu galat (unduhan tidak tampak utuh)", async () => {
    const { repo, hp, jendela } = siapkanDb();
    hp("hpbudi000001", "Budi");
    repo.sisipkanBanyakJendela(Array.from({ length: 6 }, (_, i) => jendela("hpbudi000001", AWAL + i)));
    const foto = repo.fotoEkspor("sesiuji00001");
    let n = 0;
    const jeda = async () => {
      if (++n === 2) repo.hapusSesi("sesiuji00001");
    };
    const bagian: string[] = [];
    const g = potonganCsv({ repo, sesiId: "sesiuji00001", mulaiSesi: AWAL, maks: foto.maks, label: buatLabel(foto.perangkat), ukuran: 2, jeda });
    await expect(
      (async () => {
        for await (const t of g) bagian.push(t);
      })(),
    ).rejects.toThrow("sesi dihapus selama ekspor");
    expect(bagian[0]).toBe(JUDUL_CSV);
    expect(bagian).toHaveLength(2); // judul + potongan pertama
  });

  it("jendela baru dengan id di atas batas foto tidak ikut walau waktunya lebih awal", async () => {
    const { repo, hp, jendela } = siapkanDb();
    hp("hpbudi000001", "Budi");
    repo.sisipkanBanyakJendela([jendela("hpbudi000001", AWAL + 5000), jendela("hpbudi000001", AWAL + 6000)]);
    const foto = repo.fotoEkspor("sesiuji00001");
    repo.sisipkanBanyakJendela([jendela("hpbudi000001", AWAL + 1)]); // id 3, waktu paling awal
    const isi = (await kumpulkan(
      potonganCsv({ repo, sesiId: "sesiuji00001", mulaiSesi: AWAL, maks: foto.maks, label: buatLabel(foto.perangkat), jeda: async () => {} }),
    )).join("");
    expect(isi.trim().split("\r\n")).toHaveLength(3);
    expect(isi).not.toContain(",0.001,");
  });
});

describe("bentuk angka di CSV", () => {
  const p = { label: "p01", jenis: "hp" };

  it("t_detik selalu 3 desimal dan tepat (tanpa galat pembulatan) untuk 0..3000 ms dan nilai besar", () => {
    const cek = (ms: number) => {
      const harapan = `${Math.floor(ms / 1000)}.${String(ms % 1000).padStart(3, "0")}`;
      expect(barisCsv(barisUji({ diterima_pada: AWAL + ms }), p, AWAL).split(",")[2], String(ms)).toBe(harapan);
    };
    for (let ms = 0; ms <= 3000; ms++) cek(ms);
    for (const ms of [59_999, 60_000, 3_599_999, 86_399_999, 7 * 86_400_000 + 1]) cek(ms);
  });

  it("t_detik tidak pernah memakai notasi ilmiah, juga pada selisih sangat besar", () => {
    const t = barisCsv(barisUji({ diterima_pada: AWAL + 1e15 }), p, AWAL).split(",")[2]!;
    expect(t).toMatch(/^\d+\.\d{3}$/);
  });

  it("angka kecil seperti 1e-7 tetap terbaca sebagai angka oleh pembaca CSV (Number)", () => {
    const baris = barisCsv(barisUji({ mag_std: 1e-7, keyakinan: 0 }), p, AWAL).trimEnd().split(",");
    expect(Number(baris[9])).toBe(1e-7);
    expect(Number(baris[5])).toBe(0);
  });

  it("nilai nol dan negatif nol tidak menghasilkan sel kosong", () => {
    const baris = barisCsv(barisUji({ puncak_g: 0, min_g: -0, lompatan: 0 }), p, AWAL).trimEnd().split(",");
    expect(baris[7]).toBe("0");
    expect(baris[11]).toBe("0");
    expect(baris[12]).toBe("0");
  });

  it("baris selalu 16 sel dan satu CRLF di akhir", () => {
    const t = barisCsv(barisUji(), p, AWAL);
    expect(t.endsWith("\r\n")).toBe(true);
    expect(t.slice(0, -2).split(",")).toHaveLength(16);
  });

  it("selCsv: sel kosong string dan kutip di awal diperlakukan benar", () => {
    expect(selCsv("")).toBe("");
    expect(selCsv('"')).toBe('""""');
    expect(selCsv(0)).toBe("0");
  });
});

describe("aliranDiawasi (review keamanan 3.9d, temuan 1–2)", () => {
  async function* tiga() {
    yield "a";
    yield "b";
    yield "c";
  }
  const tidur = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

  it("bawaan 2 menit", () => {
    expect(BATAS_MACET_EKSPOR_MS).toBe(120_000);
  });

  it("pembaca berhenti membaca → aliran dihancurkan dengan galat dan close terpicu", async () => {
    const aliran = aliranDiawasi(tiga(), 50);
    const tutup = new Promise<Error | undefined>((ok) => {
      let galat: Error | undefined;
      aliran.on("error", (e) => (galat = e));
      aliran.once("close", () => ok(galat));
    });
    // tidak dibaca sama sekali
    const galat = await tutup;
    expect(aliran.destroyed).toBe(true);
    expect(galat?.message).toBe("unduhan ekspor macet");
  });

  it("pembaca lambat tetapi maju (jeda < batas) → selesai utuh tanpa galat", async () => {
    // Jarak batas dan jeda dibuat lebar supaya tidak gagal hanya karena komputer sedang sibuk.
    const aliran = aliranDiawasi(tiga(), 1000);
    const isi: string[] = [];
    for await (const b of aliran) {
      isi.push(String(b));
      await tidur(400); // total > 1000 ms, tiap jeda < 1000 ms
    }
    expect(isi.join("")).toBe("abc");
    expect(aliran.errored).toBeNull();
  });

  it("setelah selesai, timer tidak menghancurkan apa-apa lagi", async () => {
    const aliran = aliranDiawasi(tiga(), 30);
    const potongan: string[] = [];
    for await (const b of aliran) potongan.push(String(b));
    await tidur(80);
    expect(potongan.join("")).toBe("abc");
    expect(aliran.errored).toBeNull();
  });
});
