import { MAKS_KOTAK_RIWAYAT, skemaRiwayatJawaban } from "@iot/shared";
import { describe, expect, it } from "vitest";
import { bukaBasisData } from "../db/basisdata.js";
import { buatRepositori } from "../db/repositori.js";
import type { BarisKotakRiwayat, BarisSesi, BarisTantangan, RentangRiwayat } from "../db/repositori.js";
import { CacheRiwayat, hitungRentang, JEDA_STABIL_MS, MAKS_ENTRI_CACHE, susunRiwayat } from "./riwayat.js";

const MULAI = 1_765_000_000_000;
const sesi = (o: Partial<BarisSesi> = {}): BarisSesi => ({
  id: "sesi00000001",
  kode: "ABC123",
  judul: "Kelas",
  status: "aktif",
  dibuat_pada: MULAI,
  selesai_pada: null,
  ...o,
});

describe("hitungRentang (3.9c)", () => {
  it("sesi aktif: akhir = sekarang; jumlah kotak dibulatkan ke atas", () => {
    expect(hitungRentang(sesi(), MULAI + 61_000, 60)).toEqual({
      mulai: MULAI,
      akhir: MULAI + 61_000,
      lebarMs: 60_000,
      jumlahKotak: 2,
    });
  });

  it("lama tepat kelipatan lebar kotak tidak menambah kotak", () => {
    expect(hitungRentang(sesi(), MULAI + 120_000, 60)!.jumlahKotak).toBe(2);
  });

  it("sesi baru dibuat (lama 0) → 1 kotak", () => {
    expect(hitungRentang(sesi(), MULAI, 60)!.jumlahKotak).toBe(1);
  });

  it("jam mundur → rentang tidak negatif, 1 kotak", () => {
    expect(hitungRentang(sesi(), MULAI - 5000, 60)).toMatchObject({ akhir: MULAI, jumlahKotak: 1 });
  });

  it("sesi selesai: akhir = selesai_pada, bukan sekarang", () => {
    const r = hitungRentang(sesi({ status: "selesai", selesai_pada: MULAI + 300_000 }), MULAI + 9e9, 60);
    expect(r).toMatchObject({ akhir: MULAI + 300_000, jumlahKotak: 5 });
  });

  it("tepat MAKS_KOTAK_RIWAYAT kotak lolos, satu milidetik lebih → null", () => {
    expect(hitungRentang(sesi(), MULAI + MAKS_KOTAK_RIWAYAT * 10_000, 10)!.jumlahKotak).toBe(MAKS_KOTAK_RIWAYAT);
    expect(hitungRentang(sesi(), MULAI + MAKS_KOTAK_RIWAYAT * 10_000 + 1, 10)).toBeNull();
  });

  it("contoh rencana: 3 jam dengan kotak 10 dtk → null; dengan 60 dtk → 180 kotak", () => {
    const tigaJam = MULAI + 3 * 3600_000;
    expect(hitungRentang(sesi(), tigaJam, 10)).toBeNull();
    expect(hitungRentang(sesi(), tigaJam, 60)!.jumlahKotak).toBe(180);
  });
});

describe("susunRiwayat (3.9c)", () => {
  const baris = (o: Partial<BarisKotakRiwayat>): BarisKotakRiwayat => ({
    kotak: 0, diam: 0, jalan: 0, lari: 0, lompat: 0, tidak_diketahui: 0,
    perangkat: 0, langkah: 0, lompatan: 0, pesan: 0, bytes_mentah: 0, bytes_terkirim: 0, latensi_rata: null,
    ...o,
  });
  const tantangan = (o: Partial<BarisTantangan>): BarisTantangan => ({
    id: "tant00000001", sesi_id: "sesi00000001", jenis: "lompat_n", target: 10,
    mulai_pada: MULAI + 10_500, berakhir_pada: MULAI + 70_900, status: "selesai", berhasil: null,
    ...o,
  });

  it("semua kotak dikirim; kotak kosong diisi 0 dan latensi null; t_s = indeks × lebar", () => {
    const r = hitungRentang(sesi(), MULAI + 180_000, 60)!;
    const j = susunRiwayat(sesi(), r, 60, [baris({ kotak: 1, jalan: 3, perangkat: 2, langkah: 9, pesan: 3, latensi_rata: 12.5 })], []);
    expect(skemaRiwayatJawaban.safeParse(j).success).toBe(true);
    expect(j.buckets.map((b) => b.t_s)).toEqual([0, 60, 120]);
    expect(j.buckets[0]).toEqual({
      t_s: 0,
      activities: { diam: 0, jalan: 0, lari: 0, lompat: 0, tidak_diketahui: 0 },
      devices: 0, steps: 0, jumps: 0, msgs: 0, bytes_raw: 0, bytes_sent: 0, latency_ms_avg: null,
    });
    expect(j.buckets[1]).toMatchObject({ activities: { jalan: 3 }, devices: 2, steps: 9, msgs: 3, latency_ms_avg: 13 });
    expect(j).toMatchObject({ session_id: "sesi00000001", status: "aktif", bucket_s: 60, start: MULAI, end: MULAI + 180_000 });
  });

  it("latensi dibulatkan ke bilangan bulat terdekat", () => {
    const r = hitungRentang(sesi(), MULAI, 60)!;
    expect(susunRiwayat(sesi(), r, 60, [baris({ latensi_rata: 7.4 })], []).buckets[0]!.latency_ms_avg).toBe(7);
    expect(susunRiwayat(sesi(), r, 60, [baris({ latensi_rata: 0 })], []).buckets[0]!.latency_ms_avg).toBe(0);
  });

  it("tantangan menjadi penanda dalam detik (dibulatkan ke bawah); berhasil 0/1/null → false/true/null", () => {
    const r = hitungRentang(sesi(), MULAI + 120_000, 60)!;
    const j = susunRiwayat(sesi(), r, 60, [], [
      tantangan({}),
      tantangan({ id: "tant00000002", jenis: "semua_diam", status: "batal", berhasil: 0 }),
      tantangan({ id: "tant00000003", jenis: "semua_diam", status: "berjalan", berhasil: 1 }),
    ]);
    expect(skemaRiwayatJawaban.safeParse(j).success).toBe(true);
    expect(j.challenges[0]).toEqual({
      id: "tant00000001", kind: "lompat_n", target: 10, start_s: 10, end_s: 70, status: "selesai", success: null,
    });
    expect(j.challenges.map((c) => c.success)).toEqual([null, false, true]);
  });

  it("tantangan dengan waktu sebelum awal sesi atau berakhir sebelum mulai tetap tidak negatif", () => {
    const r = hitungRentang(sesi(), MULAI, 60)!;
    const j = susunRiwayat(sesi(), r, 60, [], [tantangan({ mulai_pada: MULAI - 5000, berakhir_pada: MULAI - 6000 })]);
    expect(j.challenges[0]).toMatchObject({ start_s: 0, end_s: 0 });
  });
});

describe("CacheRiwayat (3.9c, opsi A)", () => {
  const L = 60_000;
  const baris = (kotak: number, pesan = 1): BarisKotakRiwayat => ({
    kotak, diam: pesan, jalan: 0, lari: 0, lompat: 0, tidak_diketahui: 0,
    perangkat: 1, langkah: 0, lompatan: 0, pesan, bytes_mentah: 0, bytes_terkirim: 0, latensi_rata: null,
  });
  /** Sumber palsu: satu baris per kotak sejak `dari`, berisi `isi` pesan; mencatat tiap `dari`. */
  const sumber = () => {
    const panggilan: number[] = [];
    const s = {
      isi: 1,
      panggilan,
      hitung: (r: RentangRiwayat, dari: number) => {
        panggilan.push(dari);
        const out: BarisKotakRiwayat[] = [];
        for (let k = Math.floor((dari - r.mulai) / r.lebarMs); k < r.jumlahKotak; k++) out.push(baris(k, s.isi));
        return out;
      },
    };
    return s;
  };
  const ambil = (c: CacheRiwayat, s: ReturnType<typeof sumber>, kini: number, b = sesi(), bucket: 10 | 30 | 60 | 300 = 60) =>
    c.ambil(b, hitungRentang(b, kini, bucket)!, bucket, kini, s.hitung);

  it("jeda stabil 30 detik", () => {
    expect(JEDA_STABIL_MS).toBe(30_000);
  });

  it("permintaan pertama menghitung dari awal; berikutnya mulai dari kotak pertama yang belum stabil", () => {
    const c = new CacheRiwayat();
    const s = sumber();
    // kini = 10 menit + 5 dtk → 11 kotak. Stabil = kotak yang berakhir ≤ kini − 30 dtk
    // → kotak 0..8 (kotak 9 berakhir di 10 menit, belum lewat 30 dtk).
    const kini = MULAI + 10 * L + 5000;
    expect(ambil(c, s, kini)).toHaveLength(11);
    expect(s.panggilan).toEqual([MULAI]);
    s.isi = 7; // data "baru" hanya terlihat di kotak yang dihitung ulang
    const h = ambil(c, s, kini + 1000);
    expect(s.panggilan[1]).toBe(MULAI + 9 * L);
    expect(h.map((b) => b.kotak)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(h.map((b) => b.pesan)).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1, 7, 7]);
  });

  it("kotak terakhir selalu dihitung ulang, juga untuk sesi yang sudah selesai", () => {
    const c = new CacheRiwayat();
    const s = sumber();
    const selesai = sesi({ status: "selesai", selesai_pada: MULAI + 3 * L });
    ambil(c, s, MULAI + 99 * L, selesai);
    ambil(c, s, MULAI + 99 * L, selesai);
    expect(s.panggilan).toEqual([MULAI, MULAI + 2 * L]);
  });

  it("belum ada kotak stabil → selalu dihitung dari awal", () => {
    const c = new CacheRiwayat();
    const s = sumber();
    ambil(c, s, MULAI + 20_000);
    ambil(c, s, MULAI + 40_000);
    expect(s.panggilan).toEqual([MULAI, MULAI]);
  });

  it("disimpan terpisah per lebar kotak", () => {
    const c = new CacheRiwayat();
    const s = sumber();
    const kini = MULAI + 10 * L;
    ambil(c, s, kini, sesi(), 60);
    ambil(c, s, kini, sesi(), 300);
    expect(s.panggilan).toEqual([MULAI, MULAI]);
  });

  it("lupakan(sesi) menghapus semua lebar kotak sesi itu saja", () => {
    const c = new CacheRiwayat();
    const s = sumber();
    const kini = MULAI + 10 * L;
    const lain = sesi({ id: "sesi00000002" });
    ambil(c, s, kini, sesi(), 60);
    ambil(c, s, kini, sesi(), 300);
    ambil(c, s, kini, lain, 60);
    c.lupakan("sesi00000001");
    s.panggilan.length = 0;
    ambil(c, s, kini, sesi(), 60);
    ambil(c, s, kini, sesi(), 300);
    ambil(c, s, kini, lain, 60);
    expect(s.panggilan).toEqual([MULAI, MULAI, MULAI + 9 * L]);
  });

  it("jam mundur (review R2): simpanan dibuang, rentang lebih pendek dihitung ulang dari awal", () => {
    const c = new CacheRiwayat();
    const s = sumber();
    ambil(c, s, MULAI + 10 * L);
    const h = ambil(c, s, MULAI + 2 * L + 1); // 3 kotak
    expect(h.map((b) => b.kotak)).toEqual([0, 1, 2]);
    expect(s.panggilan[1]).toBe(MULAI);
  });

  it("jam mundur: data baru di kotak yang tadinya stabil ikut terhitung", () => {
    const c = new CacheRiwayat();
    const s = sumber();
    const kini = MULAI + 10 * L;
    ambil(c, s, kini); // kotak 0..8 tersimpan dengan isi 1
    s.isi = 5; // jendela baru masuk dengan waktu lama setelah jam mundur 5 menit
    const h = ambil(c, s, kini - 5 * L);
    expect(h.every((b) => b.pesan === 5)).toBe(true);
  });

  it("jam mundur membuang simpanan SEMUA sesi dan lebar kotak", () => {
    const c = new CacheRiwayat();
    const s = sumber();
    const kini = MULAI + 10 * L;
    const lain = sesi({ id: "sesi00000002" });
    ambil(c, s, kini, sesi(), 60);
    ambil(c, s, kini, lain, 300);
    ambil(c, s, kini - 1, sesi(), 60); // mundur 1 ms
    expect(c.ukuran).toBe(1);
    s.panggilan.length = 0;
    ambil(c, s, kini, lain, 300);
    expect(s.panggilan).toEqual([MULAI]);
  });

  it("setelah jam mundur, permintaan berikutnya (jam maju dari titik baru) memakai simpanan lagi", () => {
    const c = new CacheRiwayat();
    const s = sumber();
    ambil(c, s, MULAI + 20 * L);
    const mundur = MULAI + 10 * L;
    ambil(c, s, mundur); // dibuang, hitung ulang penuh
    ambil(c, s, mundur + 1000); // masih di bawah jam lama, tetapi maju dari titik baru
    expect(s.panggilan).toEqual([MULAI, MULAI, MULAI + 9 * L]);
  });

  it("jam tetap (permintaan pada milidetik yang sama) tidak membuang simpanan", () => {
    const c = new CacheRiwayat();
    const s = sumber();
    const kini = MULAI + 10 * L;
    ambil(c, s, kini);
    ambil(c, s, kini);
    expect(s.panggilan).toEqual([MULAI, MULAI + 9 * L]);
  });

  it("jumlah entri dibatasi; entri tertua dibuang", () => {
    const c = new CacheRiwayat();
    const s = sumber();
    for (let i = 0; i <= MAKS_ENTRI_CACHE; i++) {
      ambil(c, s, MULAI + 10 * L, sesi({ id: `sesi${String(i).padStart(8, "0")}` }));
    }
    expect(c.ukuran).toBe(MAKS_ENTRI_CACHE);
    s.panggilan.length = 0;
    ambil(c, s, MULAI + 10 * L, sesi({ id: "sesi00000000" })); // tertua → sudah dibuang
    expect(s.panggilan).toEqual([MULAI]);
  });
});

describe("CacheRiwayat: batas stabil dan perubahan sesi (3.9c, tambahan QA)", () => {
  const L = 60_000;
  const baris = (kotak: number): BarisKotakRiwayat => ({
    kotak, diam: 1, jalan: 0, lari: 0, lompat: 0, tidak_diketahui: 0,
    perangkat: 1, langkah: 0, lompatan: 0, pesan: 1, bytes_mentah: 0, bytes_terkirim: 0, latensi_rata: null,
  });
  const hitungPalsu = (panggilan: number[]) => (r: RentangRiwayat, dari: number) => {
    panggilan.push(dari);
    const out: BarisKotakRiwayat[] = [];
    for (let k = Math.floor((dari - r.mulai) / r.lebarMs); k < r.jumlahKotak; k++) out.push(baris(k));
    return out;
  };
  const ambil = (c: CacheRiwayat, p: number[], kini: number, b = sesi(), bucket = 60) =>
    c.ambil(b, hitungRentang(b, kini, bucket)!, bucket, kini, hitungPalsu(p));

  it("kotak yang berakhir tepat 30 detik lalu sudah stabil; 1 ms lebih awal belum", () => {
    // kini = 7 menit + 30 dtk tepat: kotak 0..6 berakhir ≤ 7 menit → stabil; kotak ke-8 ada (indeks 7).
    const tepat = MULAI + 7 * L + 30_000;
    const c = new CacheRiwayat();
    const p: number[] = [];
    ambil(c, p, tepat);
    ambil(c, p, tepat);
    expect(p[1]).toBe(MULAI + 7 * L); // kotak 0..6 dipakai dari simpanan

    const c2 = new CacheRiwayat();
    const p2: number[] = [];
    ambil(c2, p2, tepat - 1);
    ambil(c2, p2, tepat - 1);
    expect(p2[1]).toBe(MULAI + 6 * L); // 1 ms kurang dari 30 dtk → kotak 6 belum stabil
  });

  it("sesi diakhiri saat tersimpan: rentang menyusut/tetap, kotak terakhir baru dihitung ulang, tak ada kotak lewat rentang", () => {
    const c = new CacheRiwayat();
    const p: number[] = [];
    const aktif = sesi();
    ambil(c, p, MULAI + 10 * L, aktif); // 10 kotak, stabil 0..8 → tersimpan 0..8? (kotak berakhir ≤ 9,5 mnt → 9 kotak)
    const selesai = sesi({ status: "selesai", selesai_pada: MULAI + 4 * L + 10_000 }); // 5 kotak
    const h = ambil(c, p, MULAI + 10 * L + 1000, selesai);
    expect(h.map((b) => b.kotak)).toEqual([0, 1, 2, 3, 4]);
    expect(p[1]).toBe(MULAI + 4 * L); // dipotong ke kotak terakhir (4)
  });

  it("sesi yang mulai-nya berbeda (id sama dipakai ulang) tidak memakai simpanan lama", () => {
    const c = new CacheRiwayat();
    const p: number[] = [];
    ambil(c, p, MULAI + 10 * L);
    const baru = sesi({ dibuat_pada: MULAI + 5000 });
    ambil(c, p, MULAI + 5000 + 10 * L, baru);
    expect(p[1]).toBe(MULAI + 5000); // dari awal sesi baru
  });

  it("yang dibuang adalah yang paling lama tidak dipakai (LRU), bukan yang paling lama dibuat", () => {
    const c = new CacheRiwayat();
    const p: number[] = [];
    const id = (i: number) => sesi({ id: `sesi${String(i).padStart(8, "0")}` });
    const kini = MULAI + 10 * L;
    for (let i = 0; i < MAKS_ENTRI_CACHE; i++) ambil(c, p, kini, id(i));
    ambil(c, p, kini, id(0)); // sesi 0 dipakai lagi → sekarang paling baru
    ambil(c, p, kini, id(MAKS_ENTRI_CACHE)); // entri ke-33 → yang tertua (sesi 1) dibuang
    p.length = 0;
    ambil(c, p, kini, id(0));
    expect(p).toEqual([MULAI + 9 * L]); // sesi 0 masih tersimpan
    p.length = 0;
    ambil(c, p, kini, id(1));
    expect(p).toEqual([MULAI]); // sesi 1 sudah dibuang
  });

  it("kotak lebih lebar (300 dtk): batas stabil dihitung dengan lebar kotak itu", () => {
    const c = new CacheRiwayat();
    const p: number[] = [];
    const kini = MULAI + 3 * 300_000 + 29_999; // kotak 0..2 berakhir ≤ 15 menit; kini − 30 dtk < 15 menit → stabil 2
    ambil(c, p, kini, sesi(), 300);
    ambil(c, p, kini, sesi(), 300);
    expect(p[1]).toBe(MULAI + 2 * 300_000);
  });

  it("susunRiwayat: tantangan dengan berakhir_pada tepat awal sesi dan latensi pecahan .5 dibulatkan ke atas", () => {
    const r = hitungRentang(sesi(), MULAI, 60)!;
    const j = susunRiwayat(sesi(), r, 60, [{
      kotak: 0, diam: 0, jalan: 0, lari: 0, lompat: 0, tidak_diketahui: 0, perangkat: 1, langkah: 0,
      lompatan: 0, pesan: 1, bytes_mentah: 0, bytes_terkirim: 0, latensi_rata: 12.5,
    }], []);
    expect(j.buckets[0]!.latency_ms_avg).toBe(13);
  });
});

describe("CacheRiwayat terhadap DB nyata: sama dengan hitung ulang penuh (3.9c, tambahan QA)", () => {
  /** Pembangkit acak dengan seed tetap (mulberry32). */
  const acak = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const AKT = ["diam", "jalan", "lari", "lompat", "tidak_diketahui"] as const;

  for (const bucket of [10, 30, 60, 300] as const) {
    it(`bucket_s=${bucket}: hasil cache = hitung ulang penuh di tiap langkah jam (data masuk seperti ingest)`, () => {
      const db = bukaBasisData(":memory:");
      try {
        const repo = buatRepositori(db);
        const rnd = acak(1234 + bucket);
        repo.buatSesi({ id: "sesi00000001", kode: "ABC123", judul: "Kelas", dibuat_pada: MULAI });
        const tambah = db.prepare(
          `INSERT INTO perangkat (id, sesi_id, nama_panggilan, nama_kerangka, jenis, platform, token_hash, bergabung_pada, dicabut_pada)
           VALUES (?, 'sesi00000001', ?, ?, ?, 'android', 'h', ?, NULL)`,
        );
        const ids = ["hp00000000a1", "hp00000000a2", "hp00000000a3"];
        ids.forEach((id) => tambah.run(id, `N${id}`, `k${id}`, "hp", MULAI));
        tambah.run("sim000000001", "Nsim", "ksim", "virtual", MULAI);
        const b = repo.ambilSesi("sesi00000001")!;
        const c = new CacheRiwayat();
        let seq = 0;
        let kini = MULAI;
        const langkahJam = [1, 999, 1000, 4000, 29_999, 30_000, 30_001, 59_999, 61_000, 7 * 60_000 + 13];
        for (let putaran = 0; putaran < 60; putaran++) {
          // jendela baru "diterima" di waktu sekarang sampai sedikit sebelum langkah berikutnya
          const maju = langkahJam[Math.floor(rnd() * langkahJam.length)]!;
          const n = Math.floor(rnd() * 4);
          for (let i = 0; i < n; i++) {
            const t = kini + Math.floor(rnd() * maju);
            const perangkat = [...ids, "sim000000001"][Math.floor(rnd() * 4)]!;
            seq++;
            db.prepare(
              `INSERT INTO jendela_aktivitas (sesi_id, perangkat_id, seq, ts_perangkat, diterima_pada, aktivitas,
                 keyakinan, langkah, lompatan, mag_rata, mag_std, frek_dominan, puncak_g, min_g, baterai,
                 bytes_mentah, bytes_terkirim, latensi_ms)
               VALUES ('sesi00000001', ?, ?, 1, ?, ?, 0.9, ?, ?, 1, 1, 1, 1, 1, 0.5, 100, 10, ?)`,
            ).run(perangkat, seq, t, AKT[Math.floor(rnd() * 5)], Math.floor(rnd() * 8), Math.floor(rnd() * 3),
              rnd() < 0.3 ? null : Math.floor(rnd() * 200));
          }
          kini += maju;
          const r = hitungRentang(b, kini, bucket);
          if (!r) break;
          const hitung = (rr: RentangRiwayat, dari: number) => repo.riwayatJendela(b.id, rr, dari);
          const dariCache = c.ambil(b, r, bucket, kini, hitung);
          expect(dariCache, `putaran ${putaran}, kini=+${kini - MULAI}`).toEqual(repo.riwayatJendela(b.id, r));
        }
      } finally {
        db.close();
      }
    });
  }

  it("setelah HP dicabut dan simpanan dilupakan, hasil kembali sama dengan hitung ulang penuh", () => {
    const db = bukaBasisData(":memory:");
    try {
      const repo = buatRepositori(db);
      repo.buatSesi({ id: "sesi00000001", kode: "ABC123", judul: "Kelas", dibuat_pada: MULAI });
      const tambah = db.prepare(
        `INSERT INTO perangkat (id, sesi_id, nama_panggilan, nama_kerangka, jenis, platform, token_hash, bergabung_pada)
         VALUES (?, 'sesi00000001', ?, ?, 'hp', 'android', 'h', ?)`,
      );
      tambah.run("hp00000000a1", "Aku", "ka", MULAI);
      tambah.run("hp00000000a2", "Bud", "kb", MULAI);
      const sisip = db.prepare(
        `INSERT INTO jendela_aktivitas (sesi_id, perangkat_id, seq, ts_perangkat, diterima_pada, aktivitas,
           keyakinan, langkah, lompatan, mag_rata, mag_std, frek_dominan, puncak_g, min_g, baterai,
           bytes_mentah, bytes_terkirim, latensi_ms)
         VALUES ('sesi00000001', ?, ?, 1, ?, 'jalan', 0.9, 1, 0, 1, 1, 1, 1, 1, 0.5, 100, 10, 20)`,
      );
      for (let m = 0; m < 10; m++) {
        sisip.run("hp00000000a1", m + 1, MULAI + m * 60_000 + 1000);
        sisip.run("hp00000000a2", m + 101, MULAI + m * 60_000 + 2000);
      }
      const b = repo.ambilSesi("sesi00000001")!;
      const kini = MULAI + 10 * 60_000 + 5000;
      const r = hitungRentang(b, kini, 60)!;
      const c = new CacheRiwayat();
      const hitung = (rr: RentangRiwayat, dari: number) => repo.riwayatJendela(b.id, rr, dari);
      c.ambil(b, r, 60, kini, hitung);
      repo.cabutPerangkat("hp00000000a2", kini);
      // tanpa lupakan: simpanan basi (ini perilaku yang DIJAGA oleh pemanggil)
      expect(c.ambil(b, r, 60, kini, hitung)[0]!.pesan).toBe(2);
      c.lupakan(b.id);
      const baru = c.ambil(b, r, 60, kini, hitung);
      expect(baru).toEqual(repo.riwayatJendela(b.id, r));
      expect(baru[0]!.pesan).toBe(1);
    } finally {
      db.close();
    }
  });
});

// Tes berat (±40 dtk), jadi tidak ikut `npm test` biasa (keputusan lead 07-12-2026). Jalankan
// sendiri saat mengubah query/simpanan riwayat, dari PowerShell:
//   $env:UJI_KINERJA = "1"; npx vitest run apps/server/src/rute/riwayat.test.ts -t kinerja
describe.runIf(process.env.UJI_KINERJA === "1")("kinerja riwayat dengan CacheRiwayat (3.9c, Q3 + opsi A)", () => {
  // Kasus terberat: 100 HP × 3 jam × 1 jendela / 2 dtk = 540 000 baris. Permintaan PERTAMA
  // memindai semuanya (±2 dtk di laptop dosen saat diukur; ambang longgar agar hanya menangkap
  // kemunduran besar). Permintaan BERIKUTNYA hanya menghitung kotak yang belum stabil: target 300 ms.
  it("540 ribu jendela: permintaan kedua lewat simpanan < 300 ms, hasil sama", { timeout: 180_000 }, () => {
    const db = bukaBasisData(":memory:");
    try {
      const repo = buatRepositori(db);
      const LAMA = 3 * 3600_000;
      repo.buatSesi({ id: "sesi00000001", kode: "ABC123", judul: "Kelas", dibuat_pada: MULAI });
      const ids = Array.from({ length: 100 }, (_, i) => `hp${String(i).padStart(10, "0")}`);
      const tambah = db.prepare(
        `INSERT INTO perangkat (id, sesi_id, nama_panggilan, nama_kerangka, jenis, platform, token_hash, bergabung_pada)
         VALUES (?, 'sesi00000001', ?, ?, 'hp', 'android', 'h', ?)`,
      );
      for (const id of ids) tambah.run(id, `N${id}`, `k${id}`, MULAI);
      const sisip = db.prepare(
        `INSERT INTO jendela_aktivitas (sesi_id, perangkat_id, seq, ts_perangkat, diterima_pada, aktivitas,
           keyakinan, langkah, lompatan, mag_rata, mag_std, frek_dominan, puncak_g, min_g, baterai,
           bytes_mentah, bytes_terkirim, latensi_ms)
         VALUES ('sesi00000001', ?, ?, 1, ?, ?, 0.9, 1, 0, 1, 1, 1, 1, 1, 0.5, 3000, 300, 40)`,
      );
      const AKT = ["diam", "jalan", "lari", "lompat", "tidak_diketahui"];
      db.transaction(() => {
        let seq = 0;
        for (let t = 0; t < LAMA; t += 2000) {
          seq++;
          ids.forEach((id, i) => sisip.run(id, seq, MULAI + t + i, AKT[(seq + i) % 5]));
        }
      })();

      const b = repo.ambilSesi("sesi00000001")!;
      const kini = MULAI + LAMA;
      const r = hitungRentang(b, kini, 60)!;
      const c = new CacheRiwayat();
      const hitung = (rr: RentangRiwayat, dari: number) => repo.riwayatJendela(b.id, rr, dari);

      let t0 = performance.now();
      const pertama = c.ambil(b, r, 60, kini, hitung);
      const msPertama = performance.now() - t0;
      t0 = performance.now();
      const kedua = c.ambil(b, r, 60, kini, hitung);
      const msKedua = performance.now() - t0;
      console.log(`riwayat 540k jendela: pertama ${msPertama.toFixed(0)} ms, kedua ${msKedua.toFixed(0)} ms`);

      expect(pertama.reduce((a, k) => a + k.pesan, 0)).toBe(540_000);
      expect(kedua).toEqual(pertama);
      expect(msPertama).toBeLessThan(20_000);
      expect(msKedua).toBeLessThan(300);
    } finally {
      db.close();
    }
  });
});
