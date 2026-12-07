import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { skemaMetrik, skemaStatistik, type Metrik, type Statistik } from "@iot/shared";
import { bukaBasisData, type BasisData } from "../db/basisdata.js";
import { buatRepositori, type BarisJendela, type Repositori } from "../db/repositori.js";
import { LayananIngest, type KeadaanPerangkat } from "../ingest/layanan-ingest.js";
import {
  Agregator,
  BATAS_AKTIVITAS_MS,
  MAKS_LEADERBOARD,
  SELANG_AGREGASI_MS,
  persentil,
  type OpsiAgregator,
} from "./agregator.js";
import { MesinTantangan, type Aksi } from "../aturan/mesin-tantangan.js";
import { Penghitung } from "./penghitung.js";

const AWAL = 1_764_480_000_000;
const SESI = "sesi0001";
const TOPIK_STAT = `kelas/${SESI}/statistik`;
const TOPIK_METRIK = `kelas/${SESI}/metrik`;

let db: BasisData;
let repo: Repositori;
let jam: { t: number };
let penghitung: Penghitung;
let ingest: LayananIngest;
let terbit: Array<{ topik: string; isi: unknown }>;
let galat: Array<{ galat: unknown; konteks: string }>;
let klien: number;
let agregator: Agregator;
const seqPerangkat = new Map<string, number>();

const NAMA = ["Andi", "Bima", "Citra", "Dedi", "Eka", "Fani", "Gita", "Hadi"];

function buatAgregator(o: Partial<OpsiAgregator> = {}): Agregator {
  agregator = new Agregator({
    repo,
    jam: () => jam.t,
    ingest,
    penghitung,
    terbitkan: (topik, isi) => terbit.push({ topik, isi }),
    jumlahKlienSesi: () => klien,
    padaGalat: (g, k) => galat.push({ galat: g, konteks: k }),
    ...o,
  });
  return agregator;
}

beforeEach(() => {
  jam = { t: AWAL };
  terbit = [];
  galat = [];
  klien = 0;
  seqPerangkat.clear();
  db = bukaBasisData(":memory:");
  repo = buatRepositori(db);
  repo.buatSesi({ id: SESI, kode: "ABC234", judul: "Kelas", dibuat_pada: AWAL });
  penghitung = new Penghitung();
  ingest = new LayananIngest({
    repo,
    jam: () => jam.t,
    penghitung,
    padaGalat: (g, k) => galat.push({ galat: g, konteks: k }),
  });
  buatAgregator();
});
afterEach(() => {
  agregator.berhenti();
  ingest.berhenti();
  vi.useRealTimers();
  db.close();
});

// --- pembantu ---------------------------------------------------------------

const idPerangkat = (i: number) => `perang0${i}`;

function tambah(i: number, jenis: "hp" | "virtual" = "hp", sesi = SESI): string {
  const id = idPerangkat(i);
  repo.tambahPerangkat({
    id,
    sesi_id: sesi,
    nama_panggilan: NAMA[i - 1]!,
    jenis,
    platform: "android",
    token_hash: "hash",
    bergabung_pada: AWAL,
  });
  return id;
}

const ident = (id: string, sesi = SESI) => ({ sesiId: sesi, perangkatId: id });

function kirimStatus(id: string, state: "online" | "latar" | "offline" = "online", offset: number | null = 0): void {
  const isi = { v: 1, state, ts: jam.t, ...(offset === null || state !== "online" ? {} : { clock_offset_ms: offset }) };
  ingest.terima(ident(id), "status", Buffer.from(JSON.stringify(isi)));
}

function kirimTel(id: string, o: Record<string, unknown> = {}): void {
  const seq = seqPerangkat.get(id) ?? 0;
  seqPerangkat.set(id, seq + 1);
  const isi = {
    v: 1,
    seq,
    ts: jam.t,
    window_ms: 2000,
    n: 100,
    activity: "diam",
    confidence: 0.9,
    steps: 0,
    jumps: 0,
    mag_mean: 9.81,
    mag_std: 0.1,
    dom_freq_hz: 0,
    peak_g: 1.02,
    min_g: 0.98,
    battery: 0.8,
    bytes_raw: 4800,
    ...o,
  };
  const h = ingest.terima(ident(id), "telemetri", Buffer.from(JSON.stringify(isi)));
  expect(h.ok, "telemetri uji harus lolos ingest").toBe(true);
}

/** HP online dengan satu telemetri yang menambah `langkah` langkah. */
function hpJalan(i: number, langkah: number, aktivitas = "jalan"): string {
  const id = tambah(i);
  kirimStatus(id);
  kirimTel(id, { activity: aktivitas, steps: langkah });
  return id;
}

function tick(): void {
  agregator.tick();
}

function siaran<T>(topik: string): T[] {
  return terbit.filter((t) => t.topik === topik).map((t) => t.isi as T);
}
const statistikTerakhir = (): Statistik => {
  const semua = siaran<Statistik>(TOPIK_STAT);
  expect(semua.length).toBeGreaterThan(0);
  return semua[semua.length - 1]!;
};
const metrikTerakhir = (): Metrik => {
  const semua = siaran<Metrik>(TOPIK_METRIK);
  expect(semua.length).toBeGreaterThan(0);
  return semua[semua.length - 1]!;
};

// --- tes --------------------------------------------------------------------

describe("persentil nearest-rank", () => {
  it("daftar kosong: null", () => expect(persentil([], 50)).toBeNull());
  it("satu elemen: elemen itu untuk persentil berapa pun", () => {
    expect(persentil([42], 0)).toBe(42);
    expect(persentil([42], 50)).toBe(42);
    expect(persentil([42], 100)).toBe(42);
  });
  it("p50 dan p95 dari 5 nilai (tidak peduli urutan masukan)", () => {
    const x = [500, 100, 300, 200, 400];
    expect(persentil(x, 50)).toBe(300);
    expect(persentil(x, 95)).toBe(500);
    expect(x).toEqual([500, 100, 300, 200, 400]);
  });
  it("p50 dari 4 nilai memakai peringkat ke-2 (bukan rata-rata)", () => expect(persentil([1, 2, 3, 4], 50)).toBe(2));
  it("p di luar 0..100 tidak keluar dari batas array", () => {
    expect(persentil([1, 2, 3], 500)).toBe(3);
    expect(persentil([1, 2, 3], -10)).toBe(1);
  });
});

describe("Agregator: sesi kosong dan bentuk keluaran", () => {
  it("menerbitkan statistik dan metrik ke topik sesi, keduanya lolos skema zod", () => {
    tick();
    expect(terbit.map((t) => t.topik)).toEqual([TOPIK_STAT, TOPIK_METRIK]);
    expect(skemaStatistik.safeParse(terbit[0]!.isi).success).toBe(true);
    expect(skemaMetrik.safeParse(terbit[1]!.isi).success).toBe(true);
    expect(galat).toHaveLength(0);
  });

  it("sesi tanpa perangkat: semua nol, leaderboard kosong, challenge null, latensi null", () => {
    tick();
    expect(statistikTerakhir()).toEqual({
      v: 1,
      ts: AWAL,
      online: { hp: 0, virtual: 0 },
      activities: { diam: 0, jalan: 0, lari: 0, lompat: 0, tidak_diketahui: 0 },
      total_steps: 0,
      total_jumps: 0,
      challenge: null,
      leaderboard: [],
    });
    const m = metrikTerakhir();
    expect(m.l1).toEqual({ devices: 0, samples_per_s: 0, bytes_raw_per_s: 0 });
    expect(m.l2).toEqual({
      msgs_in_per_s: 0,
      bytes_in_per_s: 0,
      msgs_out_per_s: 0,
      rejected: { acl: 0, schema: 0, rate: 0 },
      loss_pct: 0,
      late: 0,
    });
    expect(m.l3).toEqual({ proc_ms_p50: 0, db_rows_per_s: 0, rules_fired: 0 });
    expect(m.l4).toEqual({ subscribers: 0, latency_ms_p50: null, latency_ms_p95: null });
  });

  it("ts statistik dan metrik = jam server", () => {
    jam.t = AWAL + 12_345;
    tick();
    expect(statistikTerakhir().ts).toBe(AWAL + 12_345);
    expect(metrikTerakhir().ts).toBe(AWAL + 12_345);
  });

  it("tanpa sesi aktif: tidak ada yang diterbitkan", () => {
    repo.akhiriSesi(SESI, AWAL + 1);
    tick();
    expect(terbit).toHaveLength(0);
  });

  it("l4.subscribers diambil dari jumlahKlienSesi dengan id sesi yang benar", () => {
    const dipanggil: string[] = [];
    buatAgregator({
      jumlahKlienSesi: (s) => {
        dipanggil.push(s);
        return 7;
      },
    });
    tick();
    expect(metrikTerakhir().l4.subscribers).toBe(7);
    expect(dipanggil).toEqual([SESI]);
  });

  it("rules_fired 0 dan challenge null (belum ada fitur tantangan)", () => {
    hpJalan(1, 3);
    tick();
    expect(metrikTerakhir().l3.rules_fired).toBe(0);
    expect(statistikTerakhir().challenge).toBeNull();
  });
});

describe("Agregator: hanya HP asli di angka kelas", () => {
  it("perangkat virtual tidak masuk total, aktivitas, leaderboard; tetapi online.virtual dihitung", () => {
    hpJalan(1, 5);
    const v = tambah(2, "virtual");
    kirimStatus(v);
    kirimTel(v, { activity: "lari", steps: 8 });
    tick();
    const s = statistikTerakhir();
    expect(s.online).toEqual({ hp: 1, virtual: 1 });
    expect(s.total_steps).toBe(5);
    expect(s.activities).toMatchObject({ jalan: 1, lari: 0 });
    expect(s.leaderboard).toEqual([{ nickname: "Andi", value: 5, rank: 1 }]);
  });

  it("perangkat virtual tidak memengaruhi latensi, loss, dan late; l1.devices = hp + virtual", () => {
    const v = tambah(2, "virtual");
    kirimStatus(v);
    kirimTel(v, { seq: 0, ts: jam.t - 9000 });
    jam.t += 1500;
    kirimTel(v, { seq: 9 }); // hilang
    kirimTel(v, { seq: 2 }); // terlambat
    hpJalan(1, 0);
    tick();
    const m = metrikTerakhir();
    expect(m.l2.late).toBe(0);
    expect(m.l2.loss_pct).toBe(0);
    expect(m.l4.latency_ms_p50).toBe(0); // hanya HP asli (latensi 0)
    expect(m.l1.devices).toBe(2);
  });

  it("3.9b: virtual lewat jalur ber-flag virtual: l1.devices dan online.virtual menghitungnya, loss/late/latensi tidak", () => {
    const v = tambah(2, "virtual");
    const idv = { sesiId: SESI, perangkatId: v, virtual: true as const };
    ingest.koneksiBaru(idv);
    const kirimV = (seq: number, ts: number) =>
      ingest.terima(
        idv,
        "telemetri",
        Buffer.from(
          JSON.stringify({
            v: 1, seq, ts, window_ms: 2000, n: 100, activity: "diam", confidence: 0.9, steps: 0, jumps: 0,
            mag_mean: 9.81, mag_std: 0.1, dom_freq_hz: 0, peak_g: 1.02, min_g: 0.98, battery: 0.8, bytes_raw: 4800,
          }),
        ),
      );
    expect(kirimV(0, jam.t).ok).toBe(true);
    jam.t += 1500;
    expect(kirimV(9, jam.t).ok).toBe(true); // celah seq
    expect(kirimV(2, jam.t).ok).toBe(true); // terlambat
    hpJalan(1, 0);
    tick();
    const m = metrikTerakhir();
    expect(m.l1.devices).toBe(2);
    expect(m.l2.loss_pct).toBe(0);
    expect(m.l2.late).toBe(0);
    expect(m.l4.latency_ms_p50).toBe(0);
    expect(statistikTerakhir().online).toEqual({ hp: 1, virtual: 1 });
  });

  it("perangkat yang dicabut tidak dihitung walau keadaannya masih ada di ingest", () => {
    const a = hpJalan(1, 4);
    hpJalan(2, 6);
    repo.cabutPerangkat(a, AWAL + 5);
    tick();
    const s = statistikTerakhir();
    expect(s.total_steps).toBe(6);
    expect(s.leaderboard.map((e) => e.nickname)).toEqual(["Bima"]);
    expect(s.online.hp).toBe(1);
  });

  it("perangkat sesi lain tidak ikut dihitung", () => {
    db.prepare("INSERT INTO sesi (id, kode, judul, status, dibuat_pada, selesai_pada) VALUES (?,?,?,'selesai',?,?)").run(
      "sesi0002",
      "XYZ234",
      "Lain",
      AWAL,
      AWAL + 1,
    );
    const x = tambah(3, "hp", "sesi0002");
    ingest.terima(ident(x, "sesi0002"), "status", Buffer.from(JSON.stringify({ v: 1, state: "online", ts: jam.t })));
    hpJalan(1, 2);
    tick();
    expect(statistikTerakhir().online.hp).toBe(1);
    expect(statistikTerakhir().total_steps).toBe(2);
  });
});

describe("Agregator D1: online dari status 'online' di DB", () => {
  it("HP 'latar' atau offline tidak dihitung online", () => {
    const a = tambah(1);
    const b = tambah(2);
    tambah(3);
    kirimStatus(a, "online");
    kirimStatus(b, "latar");
    tick();
    expect(statistikTerakhir().online).toEqual({ hp: 1, virtual: 0 });
    kirimStatus(a, "offline");
    tick();
    expect(statistikTerakhir().online.hp).toBe(0);
  });
});

describe("Agregator D3: aktivitas", () => {
  it("menghitung HP online per aktivitas terakhir", () => {
    hpJalan(1, 3, "jalan");
    hpJalan(2, 5, "lari");
    hpJalan(3, 0, "diam");
    hpJalan(4, 0, "diam");
    tick();
    expect(statistikTerakhir().activities).toEqual({ diam: 2, jalan: 1, lari: 1, lompat: 0, tidak_diketahui: 0 });
  });

  it("batas 10 detik: tepat 10.000 ms masih dihitung, 10.001 ms tidak", () => {
    expect(BATAS_AKTIVITAS_MS).toBe(10_000);
    hpJalan(1, 3);
    jam.t = AWAL + 10_000;
    tick();
    expect(statistikTerakhir().activities.jalan).toBe(1);
    jam.t = AWAL + 10_001;
    tick();
    expect(statistikTerakhir().activities.jalan).toBe(0);
  });

  it("HP 'latar' tidak masuk aktivitas walau telemetri masih segar", () => {
    const a = hpJalan(1, 3);
    kirimStatus(a, "latar");
    tick();
    expect(statistikTerakhir().activities.jalan).toBe(0);
  });

  it("HP yang belum pernah kirim telemetri tidak masuk aktivitas", () => {
    kirimStatus(tambah(1));
    tick();
    expect(Object.values(statistikTerakhir().activities).reduce((a, b) => a + b, 0)).toBe(0);
  });

  it("telemetri terlambat (seq mundur) tidak menyegarkan waktu telemetri terakhir", () => {
    const a = tambah(1);
    kirimStatus(a);
    kirimTel(a, { seq: 10, activity: "jalan", steps: 1 });
    jam.t += 9000;
    kirimTel(a, { seq: 3, activity: "lari" }); // terlambat
    jam.t += 2000; // 11 dtk sejak telemetri baru terakhir
    tick();
    expect(statistikTerakhir().activities).toMatchObject({ jalan: 0, lari: 0 });
  });
});

describe("Agregator: total langkah dan lompatan", () => {
  it("menjumlahkan langkah dan lompatan semua HP", () => {
    hpJalan(1, 3);
    hpJalan(2, 4);
    const c = tambah(3);
    kirimStatus(c);
    kirimTel(c, { activity: "lompat", jumps: 6 });
    tick();
    const s = statistikTerakhir();
    expect(s.total_steps).toBe(7);
    expect(s.total_jumps).toBe(6);
  });

  it("total tetap meski HP offline (angka kumulatif)", () => {
    const a = hpJalan(1, 5);
    kirimStatus(a, "offline");
    tick();
    expect(statistikTerakhir().total_steps).toBe(5);
    expect(statistikTerakhir().online.hp).toBe(0);
  });
});

describe("Agregator D2: leaderboard", () => {
  it("diurutkan menurut langkah, nama panggilan (bukan id) dipakai", () => {
    hpJalan(1, 3);
    hpJalan(2, 8);
    hpJalan(3, 5);
    tick();
    expect(statistikTerakhir().leaderboard).toEqual([
      { nickname: "Bima", value: 8, rank: 1 },
      { nickname: "Citra", value: 5, rank: 2 },
      { nickname: "Andi", value: 3, rank: 3 },
    ]);
  });

  it("nilai 0 dikeluarkan dari leaderboard", () => {
    hpJalan(1, 0, "diam");
    hpJalan(2, 4);
    tick();
    expect(statistikTerakhir().leaderboard).toEqual([{ nickname: "Bima", value: 4, rank: 1 }]);
  });

  it("semua nilai 0: leaderboard kosong", () => {
    hpJalan(1, 0, "diam");
    hpJalan(2, 0, "diam");
    tick();
    expect(statistikTerakhir().leaderboard).toEqual([]);
  });

  it("nilai sama berbagi peringkat (1, 1, 3) dan diurut menurut nama", () => {
    hpJalan(1, 5); // Andi
    hpJalan(2, 5); // Bima
    hpJalan(3, 2); // Citra
    tick();
    expect(statistikTerakhir().leaderboard).toEqual([
      { nickname: "Andi", value: 5, rank: 1 },
      { nickname: "Bima", value: 5, rank: 1 },
      { nickname: "Citra", value: 2, rank: 3 },
    ]);
  });

  it("urutan seri tidak bergantung urutan pendaftaran (nama dulu 'Bima' lalu 'Andi')", () => {
    hpJalan(2, 6); // Bima mendaftar duluan
    hpJalan(1, 6); // Andi
    tick();
    expect(statistikTerakhir().leaderboard.map((e) => e.nickname)).toEqual(["Andi", "Bima"]);
  });

  it("paling banyak 5 entri; yang terbawah terpotong", () => {
    expect(MAKS_LEADERBOARD).toBe(5);
    for (let i = 1; i <= 7; i++) hpJalan(i, i); // 1..7 langkah
    tick();
    const lb = statistikTerakhir().leaderboard;
    expect(lb).toHaveLength(5);
    expect(lb.map((e) => e.value)).toEqual([7, 6, 5, 4, 3]);
    expect(lb.map((e) => e.rank)).toEqual([1, 2, 3, 4, 5]);
  });

  it("seri di batas potong: peringkat tetap konsisten (4, 4)", () => {
    hpJalan(1, 8);
    hpJalan(2, 7);
    hpJalan(3, 6);
    hpJalan(4, 3);
    hpJalan(5, 3);
    hpJalan(6, 3);
    tick();
    const lb = statistikTerakhir().leaderboard;
    expect(lb.map((e) => e.rank)).toEqual([1, 2, 3, 4, 4]);
    expect(lb.map((e) => e.nickname)).toEqual(["Andi", "Bima", "Citra", "Dedi", "Eka"]);
  });
});

describe("Agregator: metrik per detik dibagi selang sebenarnya", () => {
  it("tick pertama dianggap 1 detik", () => {
    for (let i = 0; i < 3; i++) penghitung.pesanMasuk(SESI, 100);
    tick();
    expect(metrikTerakhir().l2).toMatchObject({ msgs_in_per_s: 3, bytes_in_per_s: 300 });
  });

  it("selang 2,5 detik: hitungan dibagi 2,5; selang 3 detik dibulatkan 2 desimal (1/3 = 0,33)", () => {
    tick();
    jam.t += 2500;
    for (let i = 0; i < 5; i++) penghitung.pesanMasuk(SESI, 50);
    tick();
    expect(metrikTerakhir().l2).toMatchObject({ msgs_in_per_s: 2, bytes_in_per_s: 100 });
    jam.t += 3000;
    penghitung.pesanMasuk(SESI, 10);
    tick();
    expect(metrikTerakhir().l2).toMatchObject({ msgs_in_per_s: 0.33, bytes_in_per_s: 3.33 });
  });

  it("semua angka per detik (sampel, byte mentah, keluar, baris DB) memakai pembagi yang sama", () => {
    tick();
    jam.t += 2000;
    penghitung.telemetri(SESI, 100, 4800, 2000);
    penghitung.pesanKeluar(SESI);
    penghitung.pesanKeluar(SESI);
    penghitung.barisDb(SESI, 3);
    tick();
    const m = metrikTerakhir();
    expect(m.l1).toMatchObject({ samples_per_s: 50, bytes_raw_per_s: 2400 });
    expect(m.l2.msgs_out_per_s).toBe(1);
    expect(m.l3.db_rows_per_s).toBe(1.5);
  });

  it("jam tidak maju atau mundur: dianggap 1 detik (tidak membagi dengan nol atau negatif)", () => {
    tick();
    penghitung.pesanMasuk(SESI, 1);
    penghitung.pesanMasuk(SESI, 1);
    tick(); // jam sama
    expect(metrikTerakhir().l2.msgs_in_per_s).toBe(2);
    jam.t -= 5000;
    penghitung.pesanMasuk(SESI, 1);
    tick(); // jam mundur
    expect(metrikTerakhir().l2.msgs_in_per_s).toBe(1);
  });

  it("angka per detik kembali 0 di tick berikutnya bila tidak ada lalu lintas", () => {
    penghitung.pesanMasuk(SESI, 10);
    tick();
    jam.t += 1000;
    tick();
    expect(metrikTerakhir().l2.msgs_in_per_s).toBe(0);
  });

  it("proc_ms_p50 dibulatkan 2 desimal dan tidak dibagi waktu", () => {
    tick();
    jam.t += 4000;
    penghitung.waktuProses(SESI, 1.23456);
    tick();
    expect(metrikTerakhir().l3.proc_ms_p50).toBe(1.23);
  });

  it("lalu lintas lewat ingest tercermin pada l1 (sampel dan byte mentah)", () => {
    hpJalan(1, 0, "diam");
    tick();
    expect(metrikTerakhir().l1).toMatchObject({ devices: 1, samples_per_s: 100, bytes_raw_per_s: 4800 });
  });
});

describe("Agregator D4: ditolak dan late kumulatif", () => {
  it("rejected adalah total sejak sesi mulai, tidak di-nol-kan tiap tick", () => {
    penghitung.tolak(SESI, "acl");
    penghitung.tolak(SESI, "acl");
    penghitung.tolak(SESI, "schema");
    tick();
    expect(metrikTerakhir().l2.rejected).toEqual({ acl: 2, schema: 1, rate: 0 });
    jam.t += 1000;
    tick();
    expect(metrikTerakhir().l2.rejected).toEqual({ acl: 2, schema: 1, rate: 0 });
    penghitung.tolak(SESI, "rate");
    jam.t += 1000;
    tick();
    expect(metrikTerakhir().l2.rejected).toEqual({ acl: 2, schema: 1, rate: 1 });
  });

  it("late = jumlah terlambat semua HP", () => {
    const a = tambah(1);
    const b = tambah(2);
    kirimStatus(a);
    kirimStatus(b);
    kirimTel(a, { seq: 10 });
    kirimTel(a, { seq: 4 });
    kirimTel(a, { seq: 10 });
    kirimTel(b, { seq: 5 });
    kirimTel(b, { seq: 1 });
    tick();
    expect(metrikTerakhir().l2.late).toBe(3);
    jam.t += 1000;
    tick();
    expect(metrikTerakhir().l2.late).toBe(3);
  });
});

describe("Agregator T7/U1: loss_pct", () => {
  it("HP tanpa celah: 0", () => {
    hpJalan(1, 0, "diam");
    tick();
    expect(metrikTerakhir().l2.loss_pct).toBe(0);
  });

  it("satu HP kehilangan 1 dari 2 pesan (50 persen)", () => {
    const a = tambah(1);
    kirimStatus(a);
    kirimTel(a, { seq: 0 });
    jam.t += 1500;
    kirimTel(a, { seq: 2 }); // seq 1 hilang
    tick();
    expect(metrikTerakhir().l2.loss_pct).toBe(33.33); // hilang 1 / (diterima 2 + hilang 1)
  });

  it("nilai kelas = MEDIAN antar HP, bukan rata-rata (satu HP nakal tidak menggeser)", () => {
    // HP 1: 0 persen; HP 2: 0 persen; HP 3: 50 persen -> median 0
    hpJalan(1, 0, "diam");
    hpJalan(2, 0, "diam");
    const c = tambah(3);
    kirimStatus(c);
    kirimTel(c, { seq: 0 });
    jam.t += 1500;
    kirimTel(c, { seq: 3 });
    tick();
    expect(metrikTerakhir().l2.loss_pct).toBe(0);
  });

  it("dua HP (jumlah genap) dengan persen tak bulat: median dihitung dari persen per HP yang sudah dibulatkan", () => {
    // HP 1: hilang 1 dari 3 = 33,33 (dibulatkan dari 33,3333...); HP 2: hilang 2 dari 4 = 50.
    // Perilaku baru (3.10 K-2): median(33,33 ; 50) = 41,665 -> dibulatkan. Dulu median(33,3333 ; 50) = 41,6667 -> 41,67.
    // Selisih paling besar 0,01 poin; tes ini mencatat perilaku baru dan membatasi selisihnya.
    const a = tambah(1);
    kirimStatus(a);
    kirimTel(a, { seq: 0 });
    jam.t += 1500;
    kirimTel(a, { seq: 2 }); // seq 1 hilang
    const b = tambah(2);
    kirimStatus(b);
    kirimTel(b, { seq: 0 });
    jam.t += 1500;
    kirimTel(b, { seq: 3 }); // seq 1 dan 2 hilang
    tick();
    const hasil = metrikTerakhir().l2.loss_pct;
    expect(Math.abs(hasil - 41.6667)).toBeLessThanOrEqual(0.01 + 1e-9);
    expect(hasil).toBe(Math.round(((33.33 + 50) / 2) * 100) / 100);
  });

  it("HP yang belum menerima pesan apa pun tidak ikut median", () => {
    tambah(1);
    kirimStatus(idPerangkat(1)); // tanpa telemetri
    const b = tambah(2);
    kirimStatus(b);
    kirimTel(b, { seq: 0 });
    jam.t += 1500;
    kirimTel(b, { seq: 2 });
    tick();
    expect(metrikTerakhir().l2.loss_pct).toBe(33.33);
  });

  it("dibatasi 0..100 walau keadaan ingest tidak wajar (hilang negatif atau sangat besar)", () => {
    const palsu = (hilang: number, diterima: number): [string, Readonly<KeadaanPerangkat>] => [
      "x",
      {
        sesiId: SESI,
        status: "online",
        seqMaks: 0,
        offsetJamMs: null,
        langkahTotal: 0,
        lompatanTotal: 0,
        izinLangkah: 0,
        izinLompatan: 0,
        izinWaktu: 0,
        aktivitasTerakhir: null,
        telemetriTerakhir: null,
        hilang,
        terlambat: 0,
        diterima,
        latensiTerakhirMs: null,
        latensiRiwayat: [],
      },
    ];
    for (const [hilang, diterima, harapan] of [
      [-5, 1, 0],
      [1_000_000, 0, 100],
      [3, -1, 100],
    ] as const) {
      terbit = [];
      const [id, k] = palsu(hilang, diterima);
      const sesiPalsu = { ...ingest, keadaanSesi: () => [[id, k]] } as unknown as LayananIngest;
      const palsuRepo = { ...repo, namaPerangkatSesi: () => [{ id, nama_panggilan: "Andi", jenis: "hp" as const }] };
      buatAgregator({ ingest: sesiPalsu, repo: palsuRepo as unknown as Repositori });
      tick();
      expect(metrikTerakhir().l2.loss_pct, `hilang=${hilang} diterima=${diterima}`).toBe(harapan);
    }
  });
});

describe("Agregator T7: latensi p50/p95", () => {
  /** HP online dengan satu telemetri berlatensi tertentu (offset jam 0). */
  function hpLatensi(i: number, ms: number): string {
    const id = tambah(i);
    kirimStatus(id);
    kirimTel(id, { ts: jam.t - ms });
    return id;
  }

  it("tanpa data latensi: null (bukan 0)", () => {
    tambah(1);
    kirimStatus(idPerangkat(1), "online", null); // tanpa selisih jam -> latensi null
    kirimTel(idPerangkat(1));
    tick();
    expect(metrikTerakhir().l4.latency_ms_p50).toBeNull();
    expect(metrikTerakhir().l4.latency_ms_p95).toBeNull();
  });

  it("satu HP: p50 = p95 = latensinya", () => {
    hpLatensi(1, 120);
    tick();
    expect(metrikTerakhir().l4).toMatchObject({ latency_ms_p50: 120, latency_ms_p95: 120 });
  });

  it("5 HP: p50 = peringkat ke-3, p95 = peringkat ke-5 (nearest-rank)", () => {
    [500, 100, 300, 200, 400].forEach((ms, i) => hpLatensi(i + 1, ms));
    tick();
    expect(metrikTerakhir().l4).toMatchObject({ latency_ms_p50: 300, latency_ms_p95: 500 });
  });

  it("memakai MEDIAN per HP: satu lonjakan di riwayat satu HP tidak mengubah angkanya", () => {
    const a = hpLatensi(1, 100);
    for (const ms of [100, 100, 100, 50_000]) kirimTel(a, { ts: jam.t - ms });
    hpLatensi(2, 100);
    tick();
    expect(metrikTerakhir().l4).toMatchObject({ latency_ms_p50: 100, latency_ms_p95: 100 });
  });

  it("HP yang memalsukan jam hanya merusak angkanya sendiri (satu suara per HP)", () => {
    hpLatensi(1, 100);
    hpLatensi(2, 100);
    hpLatensi(3, 100);
    const palsu = tambah(4);
    kirimStatus(palsu, "online", 0);
    for (let i = 0; i < 20; i++) kirimTel(palsu, { ts: jam.t - 59_000 });
    tick();
    expect(metrikTerakhir().l4.latency_ms_p50).toBe(100);
    expect(metrikTerakhir().l4.latency_ms_p95).toBe(59_000); // hanya p95 yang terpengaruh, dan hanya oleh 1 dari 4 HP
  });

  it("pesan terlambat tidak masuk riwayat latensi", () => {
    const a = tambah(1);
    kirimStatus(a);
    kirimTel(a, { seq: 10, ts: jam.t - 100 });
    kirimTel(a, { seq: 2, ts: jam.t - 5000 }); // terlambat
    tick();
    expect(metrikTerakhir().l4.latency_ms_p50).toBe(100);
  });
});

describe("Agregator: sesi berakhir dan galat", () => {
  it("sesi yang berakhir tidak lagi diterbitkan dan catatan waktunya dibuang", () => {
    const peek = () => (agregator as unknown as { terakhir: Map<string, number> }).terakhir;
    tick();
    expect(peek().has(SESI)).toBe(true);
    terbit = [];
    repo.akhiriSesi(SESI, AWAL + 100);
    jam.t += 1000;
    tick();
    expect(terbit).toHaveLength(0);
    expect(peek().has(SESI)).toBe(false);
  });

  it("galat pada satu sesi tidak menghentikan sesi lain dan tidak melempar keluar dari tick()", () => {
    const aktif = repo.daftarSesiAktif()[0]!;
    const dua = { ...aktif, id: "sesi0002" };
    const palsuRepo = {
      ...repo,
      daftarSesiAktif: () => [aktif, dua],
      namaPerangkatSesi: (id: string) => {
        if (id === SESI) throw new Error("DB rusak");
        return repo.namaPerangkatSesi(id);
      },
    } as unknown as Repositori;
    buatAgregator({ repo: palsuRepo });
    expect(() => tick()).not.toThrow();
    expect(terbit.map((t) => t.topik)).toEqual(["kelas/sesi0002/statistik", "kelas/sesi0002/metrik"]);
    expect(galat).toHaveLength(1);
    expect(galat[0]!.konteks).toBe("agregasi statistik gagal");
  });

  it("galat membaca daftar sesi aktif: dilaporkan, tidak melempar, tidak menerbitkan", () => {
    const palsuRepo = {
      ...repo,
      daftarSesiAktif: () => {
        throw new Error("DB terkunci");
      },
    } as unknown as Repositori;
    buatAgregator({ repo: palsuRepo });
    expect(() => tick()).not.toThrow();
    expect(terbit).toHaveLength(0);
    expect(galat.map((g) => g.konteks)).toEqual(["baca sesi aktif gagal"]);
  });

  it("galat pada terbitkan sendiri ikut ditangkap per sesi (tick tetap selesai)", () => {
    buatAgregator({
      terbitkan: () => {
        throw new Error("broker mati");
      },
    });
    expect(() => tick()).not.toThrow();
    expect(galat).toHaveLength(1);
  });

  it("keluaran yang tidak lolos skema tidak diterbitkan dan dilaporkan", () => {
    jam.t = -1; // ts negatif melanggar skema `waktu`
    tick();
    expect(terbit).toHaveLength(0);
    expect(galat).toHaveLength(1);
    expect(galat[0]!.konteks).toBe("statistik tidak sesuai skema");
  });
});

describe("Agregator: log galat diredam 1 kali per menit", () => {
  function repoRusak(): Repositori {
    return {
      ...repo,
      namaPerangkatSesi: () => {
        throw new Error("rusak");
      },
    } as unknown as Repositori;
  }

  it("galat berulang tiap detik hanya dicatat sekali dalam semenit", () => {
    buatAgregator({ repo: repoRusak() });
    for (let i = 0; i < 59; i++) {
      tick();
      jam.t += 1000;
    }
    expect(galat).toHaveLength(1);
  });

  it("setelah 60 detik galat dicatat lagi; tepat 59.999 ms belum", () => {
    buatAgregator({ repo: repoRusak() });
    tick(); // t0: dicatat
    jam.t = AWAL + 59_999;
    tick();
    expect(galat).toHaveLength(1);
    jam.t = AWAL + 60_000;
    tick();
    expect(galat).toHaveLength(2);
  });

  it("jam mundur tidak membuat log membanjir", () => {
    buatAgregator({ repo: repoRusak() });
    tick();
    jam.t -= 10_000; // mundur: dicatat lagi sekali, lalu diredam dari titik baru
    tick();
    tick();
    expect(galat).toHaveLength(2);
  });
});

describe("Agregator D6: pulihkan total dari DB", () => {
  function simpanJendela(id: string, seq: number, langkah: number, lompatan: number, sesi = SESI): BarisJendela {
    return {
      sesi_id: sesi,
      perangkat_id: id,
      seq,
      ts_perangkat: 1,
      diterima_pada: 2,
      aktivitas: "jalan",
      keyakinan: 0.9,
      langkah,
      lompatan,
      mag_rata: 9.81,
      mag_std: 0.1,
      frek_dominan: 0,
      puncak_g: 1,
      min_g: 1,
      baterai: 0.5,
      bytes_mentah: 0,
      bytes_terkirim: 100,
      latensi_ms: 20,
    };
  }

  it("total, leaderboard dipulihkan, tetapi HP tetap offline dan tidak masuk aktivitas", () => {
    const a = tambah(1);
    const b = tambah(2);
    repo.simpanBatch(
      [simpanJendela(a, 0, 10, 1), simpanJendela(a, 1, 5, 0), simpanJendela(b, 0, 7, 2)],
      new Map(),
    );
    agregator.pulihkan();
    tick();
    const s = statistikTerakhir();
    expect(s.total_steps).toBe(22);
    expect(s.total_jumps).toBe(3);
    expect(s.leaderboard).toEqual([
      { nickname: "Andi", value: 15, rank: 1 },
      { nickname: "Bima", value: 7, rank: 2 },
    ]);
    expect(s.online.hp).toBe(0);
    expect(Object.values(s.activities).reduce((x, y) => x + y, 0)).toBe(0);
  });

  it("perangkat yang dicabut tidak dipulihkan", () => {
    const a = tambah(1);
    repo.simpanBatch([simpanJendela(a, 0, 10, 0)], new Map());
    repo.cabutPerangkat(a, AWAL + 1);
    agregator.pulihkan();
    tick();
    expect(statistikTerakhir().total_steps).toBe(0);
  });

  it("hanya sesi aktif dipulihkan; sesi yang sudah selesai tidak", () => {
    db.prepare("INSERT INTO sesi (id, kode, judul, status, dibuat_pada, selesai_pada) VALUES (?,?,?,'selesai',?,?)").run(
      "sesi0002",
      "XYZ234",
      "Lama",
      AWAL,
      AWAL + 1,
    );
    const x = tambah(3, "hp", "sesi0002");
    repo.simpanBatch([simpanJendela(x, 0, 9, 0, "sesi0002")], new Map());
    agregator.pulihkan();
    expect(ingest.ambilKeadaan(x)).toBeUndefined();
  });

  it("galat saat memulihkan dilaporkan dan tidak melempar", () => {
    const palsuRepo = {
      ...repo,
      daftarSesiAktif: () => {
        throw new Error("DB rusak");
      },
    } as unknown as Repositori;
    buatAgregator({ repo: palsuRepo });
    expect(() => agregator.pulihkan()).not.toThrow();
    expect(galat.map((g) => g.konteks)).toEqual(["pulihkan total statistik gagal"]);
  });

  it("pemulihan tidak menimpa perangkat yang sudah aktif di memori", () => {
    const a = hpJalan(1, 4);
    repo.simpanBatch([simpanJendela(a, 100, 999, 0)], new Map());
    agregator.pulihkan();
    tick();
    expect(statistikTerakhir().total_steps).toBe(4);
  });
});

describe("Agregator: timer", () => {
  it("mulai() menerbitkan tiap 1 detik; mulai ganda tidak menggandakan; berhenti() menghentikan", () => {
    vi.useFakeTimers();
    expect(SELANG_AGREGASI_MS).toBe(1000);
    agregator.mulai();
    agregator.mulai();
    expect(terbit).toHaveLength(0);
    vi.advanceTimersByTime(3000);
    expect(siaran(TOPIK_STAT)).toHaveLength(3);
    expect(siaran(TOPIK_METRIK)).toHaveLength(3);
    agregator.berhenti();
    vi.advanceTimersByTime(5000);
    expect(siaran(TOPIK_STAT)).toHaveLength(3);
  });

  it("berhenti() tanpa mulai() tidak melempar; boleh mulai lagi setelah berhenti", () => {
    vi.useFakeTimers();
    expect(() => agregator.berhenti()).not.toThrow();
    agregator.mulai();
    agregator.berhenti();
    agregator.mulai();
    vi.advanceTimersByTime(1000);
    expect(siaran(TOPIK_STAT)).toHaveLength(1);
  });
});

describe("Agregator 3.8b: tantangan", () => {
  let mesin: MesinTantangan;
  let aksiDiterima: Aksi[][];
  const metrikL3 = () => metrikTerakhir().l3;

  beforeEach(() => {
    // Susunan seperti broker: kait telemetri ingest -> mesin; aksi mesin -> padaAksi.
    agregator.berhenti();
    ingest.berhenti();
    mesin = new MesinTantangan(() => jam.t);
    aksiDiterima = [];
    ingest = new LayananIngest({
      repo,
      jam: () => jam.t,
      penghitung,
      padaGalat: (g, k) => galat.push({ galat: g, konteks: k }),
      padaTelemetri: (p, angka) => {
        mesin.telemetri(p.sesiId, p.perangkatId, angka);
      },
    });
    buatAgregator({ tantangan: mesin, padaAksi: (a) => aksiDiterima.push(a) });
  });

  const mulai = (kind: "lompat_n" | "langkah_n" | "semua_diam", target: number, durasiS: number, onlineAwal = 2) => {
    const h = mesin.mulai(SESI, { id: "tant0001", kind, target, durasiMs: durasiS * 1000, onlineAwal });
    expect(h.ok).toBe(true);
  };
  const duaHp = () => {
    const a = tambah(1);
    const b = tambah(2);
    kirimStatus(a);
    kirimStatus(b);
    return { a, b };
  };

  it("tanpa tantangan: challenge null dan rules_fired 0", () => {
    duaHp();
    tick();
    expect(statistikTerakhir().challenge).toBeNull();
    expect(metrikL3().rules_fired).toBe(0);
  });

  it("tantangan berjalan: challenge terisi dengan jumlah yang sudah selesai", () => {
    duaHp();
    mulai("lompat_n", 10, 30);
    tick();
    expect(statistikTerakhir().challenge).toEqual({
      id: "tant0001",
      kind: "lompat_n",
      target: 10,
      completed: 0,
      ends_at: AWAL + 30_000,
    });
    expect(galat).toHaveLength(0);
  });

  it("leaderboard tantangan lompat_n menggantikan leaderboard langkah", () => {
    const { a, b } = duaHp();
    mulai("lompat_n", 10, 30);
    jam.t += 2000;
    kirimTel(a, { jumps: 6, activity: "lompat" });
    kirimTel(b, { jumps: 4, activity: "lompat" });
    kirimTel(b, { steps: 8, activity: "jalan" }); // langkah Bima lebih banyak: leaderboard biasa = Bima saja
    tick();
    expect(statistikTerakhir().leaderboard).toEqual([
      { nickname: "Andi", value: 6, rank: 1 },
      { nickname: "Bima", value: 4, rank: 2 },
    ]);
  });

  it("HP yang selesai tampil di atas, challenge.completed naik, dan rules_fired bertambah", () => {
    const { a, b } = duaHp();
    mulai("lompat_n", 10, 30);
    jam.t += 2000;
    kirimTel(b, { jumps: 6, activity: "lompat" });
    kirimTel(a, { jumps: 6, activity: "lompat" });
    jam.t += 2000; // plafon tiap HP sekarang 12
    kirimTel(b, { jumps: 3, activity: "lompat" }); // 9
    kirimTel(a, { jumps: 4, activity: "lompat" }); // 10 = target
    tick();
    const s = statistikTerakhir();
    expect(s.challenge!.completed).toBe(1);
    expect(s.leaderboard).toEqual([
      { nickname: "Andi", value: 10, rank: 1 },
      { nickname: "Bima", value: 9, rank: 2 },
    ]);
    expect(metrikL3().rules_fired).toBe(1);
  });

  it("semua_diam memakai leaderboard langkah biasa", () => {
    const { a, b } = duaHp();
    mulai("semua_diam", 5, 30);
    kirimTel(a, { steps: 3, activity: "jalan" });
    kirimTel(b, { steps: 8, activity: "jalan" });
    tick();
    const s = statistikTerakhir();
    expect(s.challenge).toMatchObject({ kind: "semua_diam", target: 5 });
    expect(s.leaderboard).toEqual([
      { nickname: "Bima", value: 8, rank: 1 },
      { nickname: "Andi", value: 3, rank: 2 },
    ]);
  });

  it("waktu habis diperiksa SEBELUM statistik disusun: challenge null di putaran yang sama", () => {
    const { a } = duaHp();
    mulai("lompat_n", 10, 5);
    jam.t += 2000;
    kirimTel(a, { activity: "jalan", steps: 8 });
    kirimTel(a, { activity: "lompat", jumps: 3 });
    jam.t += 3000; // tepat waktu habis
    tick();
    expect(statistikTerakhir().challenge).toBeNull();
    // leaderboard kembali ke langkah biasa
    expect(statistikTerakhir().leaderboard).toEqual([{ nickname: "Andi", value: 8, rank: 1 }]);
    expect(aksiDiterima).toHaveLength(1);
    expect(aksiDiterima[0]![0]).toMatchObject({ jenis: "berakhir", sesiId: SESI, status: "selesai" });
    expect(metrikL3().rules_fired).toBe(1);
  });

  it("semua_diam berhasil: padaAksi menerima aksi berakhir dengan success true", () => {
    const { a, b } = duaHp();
    mulai("semua_diam", 5, 60);
    kirimTel(a);
    kirimTel(b);
    tick(); // syarat terpenuhi sejak AWAL
    expect(aksiDiterima).toHaveLength(0);
    jam.t += 5000;
    kirimTel(a);
    kirimTel(b);
    tick();
    expect(aksiDiterima).toHaveLength(1);
    expect(aksiDiterima[0]![0]).toMatchObject({ jenis: "berakhir", status: "selesai", success: true });
    expect(statistikTerakhir().challenge).toBeNull();
  });

  it("aksi dari periksa() tidak menimbulkan galat bila padaAksi tidak diberikan", () => {
    duaHp();
    buatAgregator({ tantangan: mesin });
    mulai("lompat_n", 10, 1);
    jam.t += 1000;
    expect(() => tick()).not.toThrow();
    expect(statistikTerakhir().challenge).toBeNull();
    expect(galat).toHaveLength(0);
  });

  it("galat di periksa() tidak menghentikan siaran statistik dan metrik; galat dilaporkan", () => {
    duaHp();
    vi.spyOn(mesin, "periksa").mockImplementation(() => {
      throw new Error("mesin rusak");
    });
    tick();
    expect(siaran(TOPIK_STAT)).toHaveLength(1);
    expect(siaran(TOPIK_METRIK)).toHaveLength(1);
    expect(galat.map((g) => g.konteks)).toContain("periksa tantangan gagal");
  });

  it("galat di ringkasan() membuat challenge null dan statistik tetap terbit dengan leaderboard biasa", () => {
    hpJalan(1, 4);
    vi.spyOn(mesin, "ringkasan").mockImplementation(() => {
      throw new Error("ringkasan rusak");
    });
    tick();
    const s = statistikTerakhir();
    expect(s.challenge).toBeNull();
    expect(s.leaderboard).toEqual([{ nickname: "Andi", value: 4, rank: 1 }]);
    expect(galat.map((g) => g.konteks)).toContain("ringkasan tantangan gagal");
  });

  it("HP virtual tidak tampil di leaderboard tantangan walau progresnya ada di mesin", () => {
    const hp = tambah(1);
    const virt = tambah(2, "virtual");
    kirimStatus(hp);
    kirimStatus(virt);
    mulai("lompat_n", 10, 30);
    jam.t += 2000;
    kirimTel(hp, { jumps: 2, activity: "lompat" });
    kirimTel(virt, { jumps: 6, activity: "lompat" });
    tick();
    expect(statistikTerakhir().leaderboard).toEqual([{ nickname: "Andi", value: 2, rank: 1 }]);
  });

  it("HP yang sudah dicabut tidak tampil di leaderboard tantangan", () => {
    const { a, b } = duaHp();
    mulai("lompat_n", 10, 30);
    jam.t += 2000;
    kirimTel(a, { jumps: 5, activity: "lompat" });
    kirimTel(b, { jumps: 3, activity: "lompat" });
    repo.cabutPerangkat(a, jam.t);
    tick();
    expect(statistikTerakhir().leaderboard).toEqual([{ nickname: "Bima", value: 3, rank: 1 }]);
  });

  it("tanpa mesin tantangan: challenge null dan rules_fired 0 seperti sebelumnya", () => {
    buatAgregator();
    hpJalan(1, 2);
    tick();
    expect(statistikTerakhir().challenge).toBeNull();
    expect(metrikL3().rules_fired).toBe(0);
  });
});
