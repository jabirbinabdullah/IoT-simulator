import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bukaBasisData, type BasisData } from "./basisdata.js";
import {
  buatRepositori,
  JENIS_PERISTIWA,
  kerangkaVirtual,
  namaVirtual,
  type BarisJendela,
  type JenisPeristiwa,
  type PerangkatBaru,
  type Repositori,
} from "./repositori.js";

let db: BasisData;
let repo: Repositori;

beforeEach(() => {
  db = bukaBasisData(":memory:");
  repo = buatRepositori(db);
});
afterEach(() => {
  db.close();
});

const sesiBaru = (id = "sesi0001", kode = "ABC123", judul = "Kelas IoT", dibuat = 1000) => ({
  id,
  kode,
  judul,
  dibuat_pada: dibuat,
});
/**
 * Sejak migrasi 004 (review 3.3 Q2) hanya boleh ada SATU sesi aktif. Untuk fixture yang butuh
 * beberapa sesi, sesi tambahan dibuat lalu langsung diakhiri lewat helper ini.
 */
const buatSesiSelesai = (id: string, kode: string, judul: string, dibuat: number, selesai = dibuat + 1) => {
  // disisipkan langsung berstatus selesai, jadi aman dipanggil saat sudah ada sesi aktif
  db.prepare(
    "INSERT INTO sesi (id, kode, judul, status, dibuat_pada, selesai_pada) VALUES (?,?,?,'selesai',?,?)",
  ).run(id, kode, judul, dibuat, selesai);
};
const perangkatBaru = (o: Partial<PerangkatBaru> = {}): PerangkatBaru => ({
  id: "perang0001",
  sesi_id: "sesi0001",
  nama_panggilan: "Budi",
  jenis: "hp",
  platform: "android",
  token_hash: "hash",
  bergabung_pada: 2000,
  ...o,
});
const jendela = (o: Partial<BarisJendela> = {}): BarisJendela => ({
  sesi_id: "sesi0001",
  perangkat_id: "perang0001",
  seq: 1,
  ts_perangkat: 10,
  diterima_pada: 11,
  aktivitas: "diam",
  keyakinan: 0.9,
  langkah: 0,
  lompatan: 0,
  mag_rata: 9.81,
  mag_std: 0.1,
  frek_dominan: 0,
  puncak_g: 1,
  min_g: 1,
  baterai: 0.5,
  bytes_mentah: 0,
  bytes_terkirim: 100,
  latensi_ms: 20,
  ...o,
});
const siapkan = () => {
  repo.buatSesi(sesiBaru());
  repo.tambahPerangkat(perangkatBaru());
};
const jumlah = (tabel: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${tabel}`).get() as { n: number }).n;

describe("repositori: sesi", () => {
  it("membuat lalu mengambil sesi dengan status aktif", () => {
    repo.buatSesi(sesiBaru());
    expect(repo.ambilSesi("sesi0001")).toEqual({
      id: "sesi0001",
      kode: "ABC123",
      judul: "Kelas IoT",
      status: "aktif",
      dibuat_pada: 1000,
      selesai_pada: null,
    });
  });
  it("mengambil sesi yang tidak ada menghasilkan undefined", () => {
    expect(repo.ambilSesi("tidakada")).toBeUndefined();
  });
  it("ambilSesiAktifMenurutKode menemukan sesi aktif", () => {
    repo.buatSesi(sesiBaru());
    expect(repo.ambilSesiAktifMenurutKode("ABC123")?.id).toBe("sesi0001");
    expect(repo.ambilSesiAktifMenurutKode("ZZZZZZ")).toBeUndefined();
  });
  it("ambilSesiAktifMenurutKode tidak mengembalikan sesi yang sudah selesai", () => {
    repo.buatSesi(sesiBaru());
    repo.akhiriSesi("sesi0001", 5000);
    expect(repo.ambilSesiAktifMenurutKode("ABC123")).toBeUndefined();
  });
  it("sesiAktifTerbaru kosong bila tidak ada sesi", () => {
    expect(repo.sesiAktifTerbaru()).toBeUndefined();
  });
  // Diubah karena migrasi 004 (review 3.3 Q2): dua sesi aktif kini ditolak DB, jadi yang diuji
  // adalah: satu-satunya sesi aktif ditemukan walau ada sesi selesai yang lebih baru/lama.
  it("sesiAktifTerbaru memilih sesi aktif dan melewati sesi selesai yang dibuat lebih baru", () => {
    buatSesiSelesai("a", "AAAAAA", "A", 100);
    repo.buatSesi(sesiBaru("b", "BBBBBB", "B", 200));
    buatSesiSelesai("c", "CCCCCC", "C", 300);
    expect(repo.sesiAktifTerbaru()?.id).toBe("b");
  });
  it("sesiAktifTerbaru dengan waktu dibuat sama dengan sesi selesai tetap memilih yang aktif", () => {
    buatSesiSelesai("a", "AAAAAA", "A", 100);
    repo.buatSesi(sesiBaru("b", "BBBBBB", "B", 100));
    expect(repo.sesiAktifTerbaru()?.id).toBe("b");
  });
  it("sesiAktifTerbaru kosong bila semua sesi sudah selesai", () => {
    buatSesiSelesai("a", "AAAAAA", "A", 100);
    buatSesiSelesai("b", "BBBBBB", "B", 200);
    expect(repo.sesiAktifTerbaru()).toBeUndefined();
  });
  it("daftarSesi urut dari yang terbaru dan termasuk sesi selesai", () => {
    buatSesiSelesai("a", "AAAAAA", "A", 100, 500);
    buatSesiSelesai("b", "BBBBBB", "B", 300);
    repo.buatSesi(sesiBaru("c", "CCCCCC", "C", 200));
    expect(repo.daftarSesi().map((s) => s.id)).toEqual(["b", "c", "a"]);
  });
  it("daftarSesi kosong pada DB baru", () => {
    expect(repo.daftarSesi()).toEqual([]);
  });
  it("kodeDipakai true untuk sesi aktif maupun selesai, false untuk kode baru", () => {
    repo.buatSesi(sesiBaru());
    expect(repo.kodeDipakai("ABC123")).toBe(true);
    repo.akhiriSesi("sesi0001", 1);
    expect(repo.kodeDipakai("ABC123")).toBe(true);
    expect(repo.kodeDipakai("QQQQQQ")).toBe(false);
  });
  it("akhiriSesi hanya berhasil sekali dan mengisi selesai_pada", () => {
    repo.buatSesi(sesiBaru());
    expect(repo.akhiriSesi("sesi0001", 5000)).toBe(true);
    expect(repo.akhiriSesi("sesi0001", 9000)).toBe(false);
    const s = repo.ambilSesi("sesi0001")!;
    expect(s.status).toBe("selesai");
    expect(s.selesai_pada).toBe(5000);
  });
  it("akhiriSesi pada sesi yang tidak ada menghasilkan false", () => {
    expect(repo.akhiriSesi("tidakada", 1)).toBe(false);
  });
  it("hapusSesi menghapus sesi dan seluruh datanya (CASCADE), false bila tidak ada", () => {
    siapkan();
    repo.sisipkanBanyakJendela([jendela()]);
    repo.catatPeristiwa({ sesi_id: "sesi0001", perangkat_id: "perang0001", waktu: 1, jenis: "gabung" });
    db.prepare("INSERT INTO tantangan (id, sesi_id, jenis, target, mulai_pada, berakhir_pada) VALUES ('t1','sesi0001','lompat_n',5,1,2)").run();
    db.prepare("INSERT INTO hasil_tantangan (tantangan_id, perangkat_id) VALUES ('t1','perang0001')").run();
    expect(repo.hapusSesi("sesi0001")).toBe(true);
    for (const t of ["sesi", "perangkat", "jendela_aktivitas", "peristiwa", "tantangan", "hasil_tantangan"]) {
      expect(jumlah(t)).toBe(0);
    }
    expect(repo.hapusSesi("sesi0001")).toBe(false);
  });
  it("hapusSesi tidak menyentuh sesi lain", () => {
    siapkan();
    buatSesiSelesai("lain", "LAIN12", "Lain", 5);
    repo.hapusSesi("lain");
    expect(repo.ambilSesi("sesi0001")).toBeDefined();
    expect(jumlah("perangkat")).toBe(1);
  });
});

describe("repositori: perangkat", () => {
  beforeEach(() => repo.buatSesi(sesiBaru()));

  it("menambah dan mengambil perangkat dengan nilai bawaan", () => {
    repo.tambahPerangkat(perangkatBaru());
    expect(repo.ambilPerangkat("perang0001")).toEqual({
      ...perangkatBaru(),
      nama_kerangka: "budi", // dihitung repositori (migrasi 002)
      terakhir_terlihat: null,
      status: "offline",
      dicabut_pada: null,
    });
    expect(repo.ambilPerangkat("tidakada")).toBeUndefined();
  });
  it("daftarPerangkatSesi urut menurut waktu bergabung dan hanya milik sesi itu", () => {
    buatSesiSelesai("lain", "LAIN12", "Lain", 5);
    repo.tambahPerangkat(perangkatBaru({ id: "p2", nama_panggilan: "Dua", bergabung_pada: 20 }));
    repo.tambahPerangkat(perangkatBaru({ id: "p1", nama_panggilan: "Satu", bergabung_pada: 10 }));
    repo.tambahPerangkat(perangkatBaru({ id: "p3", sesi_id: "lain", nama_panggilan: "Tiga" }));
    expect(repo.daftarPerangkatSesi("sesi0001").map((p) => p.id)).toEqual(["p1", "p2"]);
  });
  it("hitungPerangkat menghitung per jenis, termasuk yang sudah dicabut", () => {
    repo.tambahPerangkat(perangkatBaru({ id: "h1", nama_panggilan: "Hp1" }));
    repo.tambahPerangkat(perangkatBaru({ id: "h2", nama_panggilan: "Hp2" }));
    repo.tambahPerangkat(perangkatBaru({ id: "v1", nama_panggilan: "Vir1", jenis: "virtual", platform: "sim" }));
    repo.cabutPerangkat("h1", 99);
    expect(repo.hitungPerangkat("sesi0001", "hp")).toBe(2);
    expect(repo.hitungPerangkat("sesi0001", "virtual")).toBe(1);
    expect(repo.hitungPerangkat("kosong", "hp")).toBe(0);
  });
  it("namaDiSesi mengembalikan semua nama di sesi itu saja", () => {
    buatSesiSelesai("lain", "LAIN12", "Lain", 5);
    repo.tambahPerangkat(perangkatBaru({ id: "a", nama_panggilan: "Ani" }));
    repo.tambahPerangkat(perangkatBaru({ id: "b", nama_panggilan: "Budi" }));
    repo.tambahPerangkat(perangkatBaru({ id: "c", sesi_id: "lain", nama_panggilan: "Cici" }));
    expect(repo.namaDiSesi("sesi0001").sort()).toEqual(["Ani", "Budi"]);
    expect(repo.namaDiSesi("kosong")).toEqual([]);
  });
  it("perbaruiStatusPerangkat mengubah status dan terakhir_terlihat", () => {
    repo.tambahPerangkat(perangkatBaru());
    expect(repo.perbaruiStatusPerangkat("perang0001", "online", 7000)).toBe(true);
    const p = repo.ambilPerangkat("perang0001")!;
    expect(p.status).toBe("online");
    expect(p.terakhir_terlihat).toBe(7000);
    expect(repo.perbaruiStatusPerangkat("tidakada", "online", 1)).toBe(false);
  });
  it("perbaruiStatusPerangkat menolak status tak dikenal", () => {
    repo.tambahPerangkat(perangkatBaru());
    expect(() => repo.perbaruiStatusPerangkat("perang0001", "zombi" as never, 1)).toThrow();
  });
  it("perbaruiTerakhirTerlihat hanya mengubah waktu, bukan status", () => {
    repo.tambahPerangkat(perangkatBaru());
    expect(repo.perbaruiTerakhirTerlihat("perang0001", 8000)).toBe(true);
    const p = repo.ambilPerangkat("perang0001")!;
    expect(p.terakhir_terlihat).toBe(8000);
    expect(p.status).toBe("offline");
    expect(repo.perbaruiTerakhirTerlihat("tidakada", 1)).toBe(false);
  });
  it("perangkat yang dicabut tidak bisa menjadi online atau berubah waktu terakhir terlihatnya", () => {
    repo.tambahPerangkat(perangkatBaru());
    repo.perbaruiStatusPerangkat("perang0001", "online", 100);
    repo.cabutPerangkat("perang0001", 3000);
    expect(repo.perbaruiStatusPerangkat("perang0001", "online", 9000)).toBe(false);
    expect(repo.perbaruiTerakhirTerlihat("perang0001", 9500)).toBe(false);
    const p = repo.ambilPerangkat("perang0001")!;
    expect(p.status).toBe("offline");
    expect(p.terakhir_terlihat).toBe(100);
  });
  it("cabutPerangkat true hanya pertama kali, mengisi dicabut_pada, dan membuat offline", () => {
    repo.tambahPerangkat(perangkatBaru());
    repo.perbaruiStatusPerangkat("perang0001", "online", 1);
    expect(repo.cabutPerangkat("perang0001", 3000)).toBe(true);
    expect(repo.cabutPerangkat("perang0001", 4000)).toBe(false);
    const p = repo.ambilPerangkat("perang0001")!;
    expect(p.dicabut_pada).toBe(3000);
    expect(p.status).toBe("offline");
    expect(repo.cabutPerangkat("tidakada", 1)).toBe(false);
  });
  it("gantiNama mengubah nama; false bila perangkat tidak ada", () => {
    repo.tambahPerangkat(perangkatBaru());
    expect(repo.gantiNama("perang0001", "Budi2")).toBe(true);
    expect(repo.ambilPerangkat("perang0001")!.nama_panggilan).toBe("Budi2");
    expect(repo.gantiNama("tidakada", "Xx")).toBe(false);
  });
  it("gantiNama menolak nama yang sudah dipakai di sesi yang sama atau di luar panjang", () => {
    repo.tambahPerangkat(perangkatBaru({ id: "a", nama_panggilan: "Ani" }));
    repo.tambahPerangkat(perangkatBaru({ id: "b", nama_panggilan: "Budi" }));
    expect(() => repo.gantiNama("b", "Ani")).toThrow(/UNIQUE/);
    expect(() => repo.gantiNama("b", "X")).toThrow(/CHECK/);
    expect(repo.ambilPerangkat("b")!.nama_panggilan).toBe("Budi");
  });
});

describe("repositori: sisipkanBanyakJendela", () => {
  beforeEach(siapkan);

  it("daftar kosong menghasilkan 0 dan tidak menyisipkan apa pun", () => {
    expect(repo.sisipkanBanyakJendela([])).toBe(0);
    expect(jumlah("jendela_aktivitas")).toBe(0);
  });
  it("menyisipkan satu dan banyak jendela, mengembalikan jumlahnya", () => {
    expect(repo.sisipkanBanyakJendela([jendela()])).toBe(1);
    expect(repo.sisipkanBanyakJendela([jendela({ seq: 2 }), jendela({ seq: 3 }), jendela({ seq: 4 })])).toBe(3);
    expect(jumlah("jendela_aktivitas")).toBe(4);
  });
  it("menerima baterai dan latensi null", () => {
    repo.sisipkanBanyakJendela([jendela({ baterai: null, latensi_ms: null })]);
    const b = db.prepare("SELECT baterai, latensi_ms FROM jendela_aktivitas").get();
    expect(b).toEqual({ baterai: null, latensi_ms: null });
  });
  it("satu baris rusak (aktivitas tak dikenal) membatalkan seluruh batch", () => {
    const batch = [jendela({ seq: 1 }), jendela({ seq: 2 }), jendela({ seq: 3, aktivitas: "terbang" as never })];
    expect(() => repo.sisipkanBanyakJendela(batch)).toThrow(/CHECK/);
    expect(jumlah("jendela_aktivitas")).toBe(0);
  });
  it("baris rusak di awal batch juga membatalkan semuanya", () => {
    expect(() => repo.sisipkanBanyakJendela([jendela({ aktivitas: "x" as never }), jendela({ seq: 2 })])).toThrow();
    expect(jumlah("jendela_aktivitas")).toBe(0);
  });
  it("menolak jendela untuk perangkat yang tidak ada (FK)", () => {
    expect(() => repo.sisipkanBanyakJendela([jendela({ perangkat_id: "hantu" })])).toThrow(/FOREIGN KEY/);
  });
  it("menerima kelima nilai aktivitas yang sah", () => {
    const akt = ["diam", "jalan", "lari", "lompat", "tidak_diketahui"] as const;
    expect(repo.sisipkanBanyakJendela(akt.map((a, i) => jendela({ seq: i, aktivitas: a })))).toBe(5);
  });
});

describe("repositori: simpanBatch (ingest 3.6)", () => {
  beforeEach(siapkan);
  const terakhirTerlihat = (id = "perang0001") => repo.ambilPerangkat(id)!.terakhir_terlihat;

  it("menyimpan jendela dan memperbarui terakhir_terlihat, mengembalikan jumlah jendela", () => {
    const n = repo.simpanBatch([jendela({ seq: 1 }), jendela({ seq: 2 })], new Map([["perang0001", 5000]]));
    expect(n).toBe(2);
    expect(jumlah("jendela_aktivitas")).toBe(2);
    expect(terakhirTerlihat()).toBe(5000);
  });

  it("tanpa jendela dan tanpa terlihat: 0 dan tidak ada perubahan", () => {
    expect(repo.simpanBatch([], new Map())).toBe(0);
    expect(jumlah("jendela_aktivitas")).toBe(0);
    expect(terakhirTerlihat()).toBeNull();
  });

  it("hanya terlihat tanpa jendela tetap memperbarui terakhir_terlihat", () => {
    expect(repo.simpanBatch([], new Map([["perang0001", 777]]))).toBe(0);
    expect(terakhirTerlihat()).toBe(777);
  });

  it("hanya jendela tanpa terlihat tidak mengubah terakhir_terlihat", () => {
    expect(repo.simpanBatch([jendela()], new Map())).toBe(1);
    expect(terakhirTerlihat()).toBeNull();
  });

  it("perangkat yang sudah dicabut: terakhir_terlihat tidak diubah", () => {
    repo.perbaruiTerakhirTerlihat("perang0001", 100);
    repo.cabutPerangkat("perang0001", 200);
    repo.simpanBatch([], new Map([["perang0001", 9999]]));
    expect(terakhirTerlihat()).toBe(100);
  });

  it("id perangkat yang tidak ada di peta terlihat diabaikan tanpa galat", () => {
    expect(() => repo.simpanBatch([jendela()], new Map([["hantu", 1]]))).not.toThrow();
    expect(jumlah("jendela_aktivitas")).toBe(1);
  });

  it("galat FK pada satu jendela membatalkan SELURUH batch, termasuk terakhir_terlihat (rollback)", () => {
    const batch = [jendela({ seq: 1 }), jendela({ seq: 2 }), jendela({ seq: 3, perangkat_id: "hantu" })];
    expect(() => repo.simpanBatch(batch, new Map([["perang0001", 5000]]))).toThrow(/FOREIGN KEY/);
    expect(jumlah("jendela_aktivitas")).toBe(0);
    expect(terakhirTerlihat()).toBeNull();
  });

  it("setelah rollback, batch berikutnya yang sah tetap bisa disimpan", () => {
    expect(() => repo.simpanBatch([jendela({ perangkat_id: "hantu" })], new Map())).toThrow();
    expect(repo.simpanBatch([jendela()], new Map([["perang0001", 1]]))).toBe(1);
  });
});

describe("repositori: offlinkanSesi dan offlinkanSemua (review 3.6, T6)", () => {
  const status = (id: string) => repo.ambilPerangkat(id)!.status;
  beforeEach(() => {
    siapkan();
    buatSesiSelesai("sesi0002", "XYZ234", "Lain", 5000);
    repo.tambahPerangkat(perangkatBaru({ id: "perang0002", nama_panggilan: "Siti" }));
    repo.tambahPerangkat(perangkatBaru({ id: "perang0003", sesi_id: "sesi0002", nama_panggilan: "Joko" }));
    for (const id of ["perang0001", "perang0002", "perang0003"]) repo.perbaruiStatusPerangkat(id, "online", 3000);
    repo.perbaruiStatusPerangkat("perang0002", "latar", 3000);
  });

  it("offlinkanSesi mengubah online dan latar di sesi itu menjadi offline, sesi lain tidak tersentuh", () => {
    expect(repo.offlinkanSesi("sesi0001", 9000)).toBe(2);
    expect(status("perang0001")).toBe("offline");
    expect(status("perang0002")).toBe("offline");
    expect(status("perang0003")).toBe("online");
  });

  it("offlinkanSesi memanggil ulang tidak mengubah apa pun (0) dan tidak menimpa terakhir_terlihat yang ada", () => {
    repo.offlinkanSesi("sesi0001", 9000);
    expect(repo.ambilPerangkat("perang0001")!.terakhir_terlihat).toBe(3000);
    expect(repo.offlinkanSesi("sesi0001", 9999)).toBe(0);
  });

  it("offlinkanSesi mengisi terakhir_terlihat bila masih null", () => {
    db.prepare("UPDATE perangkat SET terakhir_terlihat = NULL WHERE id = 'perang0001'").run();
    repo.offlinkanSesi("sesi0001", 9000);
    expect(repo.ambilPerangkat("perang0001")!.terakhir_terlihat).toBe(9000);
  });

  it("offlinkanSesi untuk sesi yang tidak ada mengembalikan 0", () => {
    expect(repo.offlinkanSesi("tidakada", 1)).toBe(0);
  });

  it("offlinkanSemua mengubah semua perangkat online/latar di semua sesi menjadi offline", () => {
    expect(repo.offlinkanSemua()).toBe(3);
    for (const id of ["perang0001", "perang0002", "perang0003"]) expect(status(id)).toBe("offline");
    expect(repo.offlinkanSemua()).toBe(0);
  });
});

describe("repositori: peristiwa", () => {
  beforeEach(siapkan);

  it("menyimpan detail sebagai JSON", () => {
    repo.catatPeristiwa({
      sesi_id: "sesi0001",
      perangkat_id: "perang0001",
      waktu: 1,
      jenis: "tolak_skema",
      detail: { kode: "terlalu_besar", ukuran: 5000, ok: false, kosong: null },
    });
    const [p] = repo.peristiwaTerbaru("sesi0001", 10);
    expect(JSON.parse(p!.detail!)).toEqual({ kode: "terlalu_besar", ukuran: 5000, ok: false, kosong: null });
  });
  it("detail tidak diberikan, null, atau undefined disimpan sebagai null", () => {
    const dasar = { sesi_id: "sesi0001", perangkat_id: null, jenis: "gabung" as const };
    repo.catatPeristiwa({ ...dasar, waktu: 1 });
    repo.catatPeristiwa({ ...dasar, waktu: 2, detail: null });
    repo.catatPeristiwa({ ...dasar, waktu: 3, detail: undefined });
    expect(repo.peristiwaTerbaru("sesi0001", 10).map((p) => p.detail)).toEqual([null, null, null]);
  });
  it("peristiwaTerbaru urut dari yang terbaru dan menghormati batas", () => {
    for (let i = 1; i <= 5; i++) {
      repo.catatPeristiwa({ sesi_id: "sesi0001", perangkat_id: null, waktu: i * 10, jenis: "online" });
    }
    expect(repo.peristiwaTerbaru("sesi0001", 3).map((p) => p.waktu)).toEqual([50, 40, 30]);
    expect(repo.peristiwaTerbaru("sesi0001", 100)).toHaveLength(5);
    expect(repo.peristiwaTerbaru("sesi0001", 0)).toEqual([]);
  });
  it("waktu sama diurut dengan yang dicatat belakangan di depan", () => {
    repo.catatPeristiwa({ sesi_id: "sesi0001", perangkat_id: null, waktu: 5, jenis: "online", detail: { n: 1 } });
    repo.catatPeristiwa({ sesi_id: "sesi0001", perangkat_id: null, waktu: 5, jenis: "offline", detail: { n: 2 } });
    expect(repo.peristiwaTerbaru("sesi0001", 10).map((p) => p.jenis)).toEqual(["offline", "online"]);
  });
  it("hanya mengembalikan peristiwa milik sesi yang diminta", () => {
    buatSesiSelesai("lain", "LAIN12", "Lain", 5);
    repo.catatPeristiwa({ sesi_id: "lain", perangkat_id: null, waktu: 1, jenis: "gabung" });
    expect(repo.peristiwaTerbaru("sesi0001", 10)).toEqual([]);
  });
  it("menerima semua 13 jenis peristiwa yang sah", () => {
    expect(JENIS_PERISTIWA).toHaveLength(13);
    for (const j of JENIS_PERISTIWA) {
      repo.catatPeristiwa({ sesi_id: "sesi0001", perangkat_id: null, waktu: 1, jenis: j });
    }
    expect(jumlah("peristiwa")).toBe(13);
  });
  it("menolak jenis peristiwa tak dikenal", () => {
    expect(() =>
      repo.catatPeristiwa({ sesi_id: "sesi0001", perangkat_id: null, waktu: 1, jenis: "retas" as JenisPeristiwa }),
    ).toThrow(/CHECK/);
  });
  it("menolak peristiwa untuk sesi yang tidak ada (FK)", () => {
    expect(() => repo.catatPeristiwa({ sesi_id: "hantu", perangkat_id: null, waktu: 1, jenis: "gabung" })).toThrow(
      /FOREIGN KEY/,
    );
  });
  it("peristiwa tetap ada dengan perangkat_id null bila perangkatnya dihapus (SET NULL)", () => {
    repo.catatPeristiwa({ sesi_id: "sesi0001", perangkat_id: "perang0001", waktu: 1, jenis: "gabung" });
    db.prepare("DELETE FROM perangkat WHERE id = 'perang0001'").run();
    const [p] = repo.peristiwaTerbaru("sesi0001", 10);
    expect(p!.perangkat_id).toBeNull();
  });
});

describe("repositori: batasan CHECK, UNIQUE, dan FK di DDL", () => {
  it("menolak judul kosong dan 81 karakter, menerima 1 dan 80", () => {
    expect(() => repo.buatSesi(sesiBaru("a", "AAAAAA", ""))).toThrow(/CHECK/);
    expect(() => repo.buatSesi(sesiBaru("b", "BBBBBB", "x".repeat(81)))).toThrow(/CHECK/);
    expect(() => repo.buatSesi(sesiBaru("c", "CCCCCC", "x"))).not.toThrow();
    repo.akhiriSesi("c", 2); // hanya satu sesi aktif boleh ada (migrasi 004)
    expect(() => repo.buatSesi(sesiBaru("d", "DDDDDD", "x".repeat(80)))).not.toThrow();
  });
  it("menolak kode sesi ganda dan id sesi ganda", () => {
    repo.buatSesi(sesiBaru("a", "AAAAAA"));
    expect(() => repo.buatSesi(sesiBaru("b", "AAAAAA"))).toThrow(/UNIQUE/);
    expect(() => repo.buatSesi(sesiBaru("a", "BBBBBB"))).toThrow(/UNIQUE|PRIMARY/);
  });
  it("menolak kode ganda walau sesi pertama sudah selesai", () => {
    repo.buatSesi(sesiBaru("a", "AAAAAA"));
    repo.akhiriSesi("a", 1);
    expect(() => repo.buatSesi(sesiBaru("b", "AAAAAA"))).toThrow(/UNIQUE/);
  });
  it("menolak nama panggilan 1 dan 21 karakter, menerima 2 dan 20", () => {
    repo.buatSesi(sesiBaru());
    expect(() => repo.tambahPerangkat(perangkatBaru({ id: "p1", nama_panggilan: "A" }))).toThrow(/CHECK/);
    expect(() => repo.tambahPerangkat(perangkatBaru({ id: "p2", nama_panggilan: "A".repeat(21) }))).toThrow(/CHECK/);
    expect(() => repo.tambahPerangkat(perangkatBaru({ id: "p3", nama_panggilan: "Ab" }))).not.toThrow();
    expect(() => repo.tambahPerangkat(perangkatBaru({ id: "p4", nama_panggilan: "A".repeat(20) }))).not.toThrow();
  });
  it("menolak nama ganda di sesi yang sama tetapi boleh sama di sesi lain", () => {
    repo.buatSesi(sesiBaru());
    buatSesiSelesai("lain", "LAIN12", "Lain", 5);
    repo.tambahPerangkat(perangkatBaru({ id: "p1" }));
    expect(() => repo.tambahPerangkat(perangkatBaru({ id: "p2" }))).toThrow(/UNIQUE/);
    expect(() => repo.tambahPerangkat(perangkatBaru({ id: "p3", sesi_id: "lain" }))).not.toThrow();
  });
  it("menolak jenis dan platform perangkat tak dikenal", () => {
    repo.buatSesi(sesiBaru());
    expect(() => repo.tambahPerangkat(perangkatBaru({ id: "p1", jenis: "robot" as never }))).toThrow(/CHECK/);
    expect(() => repo.tambahPerangkat(perangkatBaru({ id: "p2", nama_panggilan: "Dua", platform: "windows" as never }))).toThrow(
      /CHECK/,
    );
  });
  it("menolak status sesi tak dikenal", () => {
    repo.buatSesi(sesiBaru());
    expect(() => db.prepare("UPDATE sesi SET status = 'ditunda' WHERE id = 'sesi0001'").run()).toThrow(/CHECK/);
  });
  it("menolak perangkat untuk sesi yang tidak ada (FK)", () => {
    expect(() => repo.tambahPerangkat(perangkatBaru({ sesi_id: "hantu" }))).toThrow(/FOREIGN KEY/);
  });
  it("menolak target tantangan 0 dan 201, menerima 1 dan 200", () => {
    repo.buatSesi(sesiBaru());
    const sisip = (id: string, target: number) =>
      db
        .prepare("INSERT INTO tantangan (id, sesi_id, jenis, target, mulai_pada, berakhir_pada) VALUES (?,?,?,?,1,2)")
        .run(id, "sesi0001", "lompat_n", target);
    expect(() => sisip("t0", 0)).toThrow(/CHECK/);
    expect(() => sisip("t201", 201)).toThrow(/CHECK/);
    expect(() => sisip("t1", 1)).not.toThrow();
    expect(() => sisip("t200", 200)).not.toThrow();
  });
  it("menolak jenis tantangan tak dikenal dan tantangan untuk sesi yang tidak ada", () => {
    repo.buatSesi(sesiBaru());
    expect(() =>
      db
        .prepare("INSERT INTO tantangan (id, sesi_id, jenis, target, mulai_pada, berakhir_pada) VALUES ('t','sesi0001','lari_n',5,1,2)")
        .run(),
    ).toThrow(/CHECK/);
    expect(() =>
      db
        .prepare("INSERT INTO tantangan (id, sesi_id, jenis, target, mulai_pada, berakhir_pada) VALUES ('t','hantu','lompat_n',5,1,2)")
        .run(),
    ).toThrow(/FOREIGN KEY/);
  });
});

describe("repositori: keamanan masukan SQL", () => {
  it("judul berisi SQL tersimpan apa adanya dan tabel sesi tetap ada", () => {
    const jahat = "x'); DROP TABLE sesi;--";
    repo.buatSesi(sesiBaru("a", "AAAAAA", jahat));
    expect(repo.ambilSesi("a")!.judul).toBe(jahat);
    expect(jumlah("sesi")).toBe(1);
  });
  it("kode dan nama berisi SQL diperlakukan sebagai teks biasa", () => {
    repo.buatSesi(sesiBaru());
    const nama = "a' OR '1'='1";
    repo.tambahPerangkat(perangkatBaru({ nama_panggilan: nama }));
    expect(repo.namaDiSesi("sesi0001")).toEqual([nama]);
    expect(repo.ambilSesiAktifMenurutKode("' OR '1'='1")).toBeUndefined();
    expect(repo.kodeDipakai("ABC123' OR '1'='1")).toBe(false);
    expect(repo.ambilSesi("x' OR 1=1 --")).toBeUndefined();
    expect(jumlah("perangkat")).toBe(1);
  });
  it("detail peristiwa berisi SQL tersimpan sebagai teks", () => {
    siapkan();
    repo.catatPeristiwa({
      sesi_id: "sesi0001",
      perangkat_id: null,
      waktu: 1,
      jenis: "perintah",
      detail: { k: "'); DROP TABLE peristiwa;--" },
    });
    expect(jumlah("peristiwa")).toBe(1);
  });
});

// Review 3.2 T2: keunikan nama memakai kerangka nama (nama yang tampak sama dianggap sama).
describe("repositori: kerangka nama (review 3.2 T2)", () => {
  beforeEach(() => {
    repo.buatSesi(sesiBaru());
    buatSesiSelesai("lain", "LAIN12", "Lain", 5);
  });

  it("'Budi' dan 'Budı' (i tanpa titik) di sesi yang sama: insert kedua ditolak UNIQUE", () => {
    repo.tambahPerangkat(perangkatBaru({ id: "p1", nama_panggilan: "Budi" }));
    expect(() => repo.tambahPerangkat(perangkatBaru({ id: "p2", nama_panggilan: "Budı" }))).toThrow(/UNIQUE/);
    expect(jumlah("perangkat")).toBe(1);
  });
  it("'Budi' dan 'Bu-di' juga bentrok di sesi yang sama", () => {
    repo.tambahPerangkat(perangkatBaru({ id: "p1", nama_panggilan: "Budi" }));
    expect(() => repo.tambahPerangkat(perangkatBaru({ id: "p2", nama_panggilan: "Bu-di" }))).toThrow(/UNIQUE/);
  });
  it("nama yang tampak sama boleh dipakai di sesi berbeda", () => {
    repo.tambahPerangkat(perangkatBaru({ id: "p1", nama_panggilan: "Budi" }));
    expect(() =>
      repo.tambahPerangkat(perangkatBaru({ id: "p2", sesi_id: "lain", nama_panggilan: "Budı" })),
    ).not.toThrow();
    expect(repo.ambilPerangkat("p2")!.nama_kerangka).toBe("budi");
  });
  it("tambahPerangkat mengisi nama_kerangka otomatis dan nama asli tetap utuh", () => {
    repo.tambahPerangkat(perangkatBaru({ id: "p1", nama_panggilan: "Búdı.X" }));
    const p = repo.ambilPerangkat("p1")!;
    expect(p.nama_panggilan).toBe("Búdı.X");
    expect(p.nama_kerangka).toBe("budix");
  });
  it("gantiNama memperbarui nama_kerangka", () => {
    repo.tambahPerangkat(perangkatBaru({ id: "p1", nama_panggilan: "Budi" }));
    expect(repo.gantiNama("p1", "Ani Putri")).toBe(true);
    const p = repo.ambilPerangkat("p1")!;
    expect(p.nama_panggilan).toBe("Ani Putri");
    expect(p.nama_kerangka).toBe("aniputri");
  });
  it("gantiNama ke nama yang kerangkanya bentrok melempar galat dan data lama tetap", () => {
    repo.tambahPerangkat(perangkatBaru({ id: "a", nama_panggilan: "Ani" }));
    repo.tambahPerangkat(perangkatBaru({ id: "b", nama_panggilan: "Budi" }));
    expect(() => repo.gantiNama("b", "Anı")).toThrow(/UNIQUE/);
    expect(() => repo.gantiNama("b", "A.n.i")).toThrow(/UNIQUE/);
    const b = repo.ambilPerangkat("b")!;
    expect(b.nama_panggilan).toBe("Budi");
    expect(b.nama_kerangka).toBe("budi");
  });
  it("gantiNama ke nama yang sama dengan miliknya sendiri tidak bentrok", () => {
    repo.tambahPerangkat(perangkatBaru({ id: "a", nama_panggilan: "Budi" }));
    expect(() => repo.gantiNama("a", "BUDI")).not.toThrow();
    expect(repo.ambilPerangkat("a")!.nama_panggilan).toBe("BUDI");
  });
  it("namaMiripDipakai: true untuk nama mirip di sesi yang sama, false untuk nama lain atau sesi lain", () => {
    repo.tambahPerangkat(perangkatBaru({ id: "p1", nama_panggilan: "Budi" }));
    expect(repo.namaMiripDipakai("sesi0001", "Budi")).toBe(true);
    expect(repo.namaMiripDipakai("sesi0001", "Budı")).toBe(true);
    expect(repo.namaMiripDipakai("sesi0001", "B.u.d.i")).toBe(true);
    expect(repo.namaMiripDipakai("sesi0001", "Budo")).toBe(false);
    expect(repo.namaMiripDipakai("lain", "Budi")).toBe(false);
    expect(repo.namaMiripDipakai("tidakada", "Budi")).toBe(false);
  });
});

// Review ulang 3.2 R2 (migrasi 003): nama milik perangkat yang dicabut tidak lagi terkunci.
describe("repositori: nama perangkat yang dicabut bebas dipakai lagi (review ulang 3.2 R2)", () => {
  beforeEach(() => repo.buatSesi(sesiBaru()));

  it("si iseng 'Budi' dicabut → Budi asli bisa join dengan 'Budi'", () => {
    repo.tambahPerangkat(perangkatBaru({ id: "iseng", nama_panggilan: "Budi" }));
    expect(repo.namaMiripDipakai("sesi0001", "Budi")).toBe(true);
    expect(repo.cabutPerangkat("iseng", 50)).toBe(true);
    expect(repo.namaMiripDipakai("sesi0001", "Budi")).toBe(false);
    expect(() => repo.tambahPerangkat(perangkatBaru({ id: "asli", nama_panggilan: "Budi" }))).not.toThrow();
    // baris lama tetap ada untuk riwayat
    expect(repo.ambilPerangkat("iseng")!.dicabut_pada).toBe(50);
  });
  it("dosen bisa mengganti 'Budi2' menjadi 'Budi' setelah si iseng dicabut", () => {
    repo.tambahPerangkat(perangkatBaru({ id: "iseng", nama_panggilan: "Budi" }));
    repo.tambahPerangkat(perangkatBaru({ id: "asli", nama_panggilan: "Budi2" }));
    expect(() => repo.gantiNama("asli", "Budi")).toThrow(/UNIQUE/);
    repo.cabutPerangkat("iseng", 50);
    expect(repo.gantiNama("asli", "Budi")).toBe(true);
  });
  it("dua perangkat aktif dengan nama sama persis tetap ditolak", () => {
    repo.tambahPerangkat(perangkatBaru({ id: "p1", nama_panggilan: "Budi" }));
    expect(() => repo.tambahPerangkat(perangkatBaru({ id: "p2", nama_panggilan: "Budi" }))).toThrow(/UNIQUE/);
  });
});

describe("repositori: gantiNama hanya untuk perangkat aktif (review 3.2 R2-b)", () => {
  beforeEach(() => repo.buatSesi(sesiBaru()));
  it("perangkat yang dicabut tidak bisa diganti namanya (mencegah dua 'Budi' di riwayat)", () => {
    repo.tambahPerangkat(perangkatBaru({ id: "aktif", nama_panggilan: "Budi" }));
    repo.tambahPerangkat(perangkatBaru({ id: "dicabut", nama_panggilan: "Ani" }));
    repo.cabutPerangkat("dicabut", 50);
    expect(repo.gantiNama("dicabut", "Budi")).toBe(false);
    expect(repo.ambilPerangkat("dicabut")!.nama_panggilan).toBe("Ani");
  });
});

describe("repositori: hitungPerangkatAktif dan kerangkaDipakai (tugas 3.4)", () => {
  beforeEach(() => {
    repo.buatSesi(sesiBaru());
    buatSesiSelesai("sesi0002", "XYZ789", "Lain", 10);
  });

  it("sesi kosong -> 0 dan kerangka tidak dipakai", () => {
    expect(repo.hitungPerangkatAktif("sesi0001", "hp")).toBe(0);
    expect(repo.kerangkaDipakai("sesi0001", "budi")).toBe(false);
  });

  it("hitungPerangkatAktif tidak menghitung yang dicabut, tetapi hitungPerangkat tetap", () => {
    repo.tambahPerangkat(perangkatBaru({ id: "p1", nama_panggilan: "Ani" }));
    repo.tambahPerangkat(perangkatBaru({ id: "p2", nama_panggilan: "Budi" }));
    repo.cabutPerangkat("p1", 50);
    expect(repo.hitungPerangkatAktif("sesi0001", "hp")).toBe(1);
    expect(repo.hitungPerangkat("sesi0001", "hp")).toBe(2);
  });

  it("hitungPerangkatAktif memisahkan jenis dan sesi", () => {
    repo.tambahPerangkat(perangkatBaru({ id: "p1", nama_panggilan: "Ani" }));
    repo.tambahPerangkat(perangkatBaru({ id: "s1", nama_panggilan: "Sim", jenis: "virtual", platform: "sim" }));
    repo.tambahPerangkat(perangkatBaru({ id: "x1", sesi_id: "sesi0002", nama_panggilan: "Ani" }));
    expect(repo.hitungPerangkatAktif("sesi0001", "hp")).toBe(1);
    expect(repo.hitungPerangkatAktif("sesi0001", "virtual")).toBe(1);
    expect(repo.hitungPerangkatAktif("sesi0002", "hp")).toBe(1);
    expect(repo.hitungPerangkatAktif("tidakada", "hp")).toBe(0);
  });

  it("kerangkaDipakai: ya untuk perangkat aktif, tidak setelah dicabut, dan terpisah per sesi", () => {
    repo.tambahPerangkat(perangkatBaru({ id: "p1", nama_panggilan: "Rína" }));
    expect(repo.kerangkaDipakai("sesi0001", "rina")).toBe(true);
    expect(repo.kerangkaDipakai("sesi0002", "rina")).toBe(false);
    expect(repo.kerangkaDipakai("sesi0001", "Rina")).toBe(false); // harus kerangka, bukan nama
    repo.cabutPerangkat("p1", 50);
    expect(repo.kerangkaDipakai("sesi0001", "rina")).toBe(false);
  });

  it("kerangkaDipakai aman terhadap masukan berisi tanda kutip SQL", () => {
    expect(repo.kerangkaDipakai("sesi0001", "x' OR '1'='1")).toBe(false);
  });

  describe("kerangkaDipakaiSelain (3.8d, K12)", () => {
    it("perangkat itu sendiri tidak dihitung (Rina -> rina boleh)", () => {
      repo.tambahPerangkat(perangkatBaru({ id: "p1", nama_panggilan: "Rina" }));
      expect(repo.kerangkaDipakai("sesi0001", "rina")).toBe(true);
      expect(repo.kerangkaDipakaiSelain("sesi0001", "rina", "p1")).toBe(false);
    });

    it("perangkat aktif lain dengan kerangka sama dihitung", () => {
      repo.tambahPerangkat(perangkatBaru({ id: "p1", nama_panggilan: "Rina" }));
      repo.tambahPerangkat(perangkatBaru({ id: "p2", nama_panggilan: "Budi" }));
      expect(repo.kerangkaDipakaiSelain("sesi0001", "rina", "p2")).toBe(true);
      expect(repo.kerangkaDipakaiSelain("sesi0001", "rina", "tidakada")).toBe(true);
    });

    it("perangkat yang sudah dicabut tidak dihitung", () => {
      repo.tambahPerangkat(perangkatBaru({ id: "p1", nama_panggilan: "Rina" }));
      repo.tambahPerangkat(perangkatBaru({ id: "p2", nama_panggilan: "Budi" }));
      repo.cabutPerangkat("p1", 50);
      expect(repo.kerangkaDipakaiSelain("sesi0001", "rina", "p2")).toBe(false);
    });

    it("sesi lain tidak dihitung", () => {
      repo.tambahPerangkat(perangkatBaru({ id: "x1", sesi_id: "sesi0002", nama_panggilan: "Rina" }));
      repo.tambahPerangkat(perangkatBaru({ id: "p2", nama_panggilan: "Budi" }));
      expect(repo.kerangkaDipakaiSelain("sesi0001", "rina", "p2")).toBe(false);
    });

    it("aman terhadap masukan berisi tanda kutip SQL", () => {
      expect(repo.kerangkaDipakaiSelain("sesi0001", "x' OR '1'='1", "p1")).toBe(false);
    });
  });
});

describe("repositori: pertanyaan statistik (3.7b)", () => {
  const tambah = (id: string, nama: string, jenis: "hp" | "virtual" = "hp", sesi = "sesi0001") =>
    repo.tambahPerangkat(perangkatBaru({ id, nama_panggilan: nama, jenis, sesi_id: sesi }));
  beforeEach(() => repo.buatSesi(sesiBaru()));

  describe("daftarSesiAktif", () => {
    it("kosong bila tidak ada sesi", () => {
      db.prepare("DELETE FROM sesi").run();
      expect(repo.daftarSesiAktif()).toEqual([]);
    });

    it("hanya mengembalikan sesi berstatus aktif", () => {
      buatSesiSelesai("sesi0002", "XYZ234", "Lama", 10);
      expect(repo.daftarSesiAktif().map((s) => s.id)).toEqual(["sesi0001"]);
      repo.akhiriSesi("sesi0001", 5000);
      expect(repo.daftarSesiAktif()).toEqual([]);
    });
  });

  describe("hitungOnline", () => {
    it("sesi tanpa perangkat: 0", () => {
      expect(repo.hitungOnline("sesi0001", "hp")).toBe(0);
      expect(repo.hitungOnline("tidakada", "virtual")).toBe(0);
    });

    it("hanya status online yang dihitung; latar dan offline tidak", () => {
      tambah("hp000001", "Aaa");
      tambah("hp000002", "Bbb");
      tambah("hp000003", "Ccc");
      repo.perbaruiStatusPerangkat("hp000001", "online", 1);
      repo.perbaruiStatusPerangkat("hp000002", "latar", 1);
      // hp000003 tetap offline (bawaan)
      expect(repo.hitungOnline("sesi0001", "hp")).toBe(1);
    });

    it("perangkat yang dicabut tidak dihitung walau statusnya online", () => {
      tambah("hp000001", "Aaa");
      tambah("hp000002", "Bbb");
      repo.perbaruiStatusPerangkat("hp000001", "online", 1);
      repo.perbaruiStatusPerangkat("hp000002", "online", 1);
      expect(repo.hitungOnline("sesi0001", "hp")).toBe(2);
      repo.cabutPerangkat("hp000002", 50);
      expect(repo.hitungOnline("sesi0001", "hp")).toBe(1);
    });

    it("dipisah menurut jenis hp dan virtual", () => {
      tambah("hp000001", "Aaa");
      tambah("vr000001", "Vvx", "virtual");
      tambah("vr000002", "Vvy", "virtual");
      for (const id of ["hp000001", "vr000001", "vr000002"]) repo.perbaruiStatusPerangkat(id, "online", 1);
      expect(repo.hitungOnline("sesi0001", "hp")).toBe(1);
      expect(repo.hitungOnline("sesi0001", "virtual")).toBe(2);
    });

    it("tidak mencampur sesi lain", () => {
      buatSesiSelesai("sesi0002", "XYZ234", "Lain", 10);
      tambah("hp000001", "Aaa");
      tambah("hp000009", "Zzz", "hp", "sesi0002");
      repo.perbaruiStatusPerangkat("hp000009", "online", 1);
      expect(repo.hitungOnline("sesi0001", "hp")).toBe(0);
      expect(repo.hitungOnline("sesi0002", "hp")).toBe(1);
    });
  });

  describe("namaPerangkatSesi", () => {
    it("mengembalikan id, nama panggilan, dan jenis, TANPA token_hash dan data lain", () => {
      tambah("hp000001", "Andi");
      tambah("vr000001", "Bot", "virtual");
      const hasil = repo.namaPerangkatSesi("sesi0001");
      expect(hasil).toHaveLength(2);
      for (const h of hasil) expect(Object.keys(h).sort()).toEqual(["id", "jenis", "nama_panggilan"]);
      expect(JSON.stringify(hasil)).not.toContain("hash");
      expect(hasil.find((h) => h.id === "hp000001")).toEqual({ id: "hp000001", nama_panggilan: "Andi", jenis: "hp" });
      expect(hasil.find((h) => h.id === "vr000001")!.jenis).toBe("virtual");
    });

    it("perangkat yang dicabut tidak ikut; sesi lain tidak ikut", () => {
      buatSesiSelesai("sesi0002", "XYZ234", "Lain", 10);
      tambah("hp000001", "Andi");
      tambah("hp000002", "Budi");
      tambah("hp000009", "Zed", "hp", "sesi0002");
      repo.cabutPerangkat("hp000002", 5);
      expect(repo.namaPerangkatSesi("sesi0001").map((p) => p.id)).toEqual(["hp000001"]);
    });

    it("sesi kosong atau tidak dikenal: daftar kosong", () => {
      expect(repo.namaPerangkatSesi("sesi0001")).toEqual([]);
      expect(repo.namaPerangkatSesi("tidakada")).toEqual([]);
    });
  });

  describe("totalPerPerangkat", () => {
    it("tanpa jendela: kosong", () => {
      tambah("hp000001", "Aaa");
      expect(repo.totalPerPerangkat("sesi0001")).toEqual([]);
    });

    it("menjumlahkan langkah dan lompatan per perangkat", () => {
      tambah("hp000001", "Aaa");
      tambah("hp000002", "Bbb");
      repo.simpanBatch(
        [
          jendela({ perangkat_id: "hp000001", seq: 1, langkah: 3, lompatan: 1 }),
          jendela({ perangkat_id: "hp000001", seq: 2, langkah: 4, lompatan: 0 }),
          jendela({ perangkat_id: "hp000002", seq: 1, langkah: 10, lompatan: 2 }),
        ],
        new Map(),
      );
      const hasil = repo.totalPerPerangkat("sesi0001");
      expect(hasil).toHaveLength(2);
      expect(hasil.find((h) => h.perangkat_id === "hp000001")).toEqual({ perangkat_id: "hp000001", langkah: 7, lompatan: 1 });
      expect(hasil.find((h) => h.perangkat_id === "hp000002")).toEqual({ perangkat_id: "hp000002", langkah: 10, lompatan: 2 });
    });

    it("perangkat yang dicabut dan sesi lain tidak ikut dijumlahkan", () => {
      buatSesiSelesai("sesi0002", "XYZ234", "Lain", 10);
      tambah("hp000001", "Aaa");
      tambah("hp000002", "Bbb");
      tambah("hp000009", "Zzz", "hp", "sesi0002");
      repo.simpanBatch(
        [
          jendela({ perangkat_id: "hp000001", seq: 1, langkah: 3 }),
          jendela({ perangkat_id: "hp000002", seq: 1, langkah: 8 }),
          jendela({ sesi_id: "sesi0002", perangkat_id: "hp000009", seq: 1, langkah: 99 }),
        ],
        new Map(),
      );
      repo.cabutPerangkat("hp000002", 9);
      expect(repo.totalPerPerangkat("sesi0001")).toEqual([{ perangkat_id: "hp000001", langkah: 3, lompatan: 0 }]);
    });
  });
});

describe("repositori: tantangan (3.8b)", () => {
  const tantanganBaru = (o: Partial<Parameters<Repositori["buatTantangan"]>[0]> = {}) => ({
    id: "tant0001",
    sesi_id: "sesi0001",
    jenis: "lompat_n" as const,
    target: 10,
    mulai_pada: 5000,
    berakhir_pada: 35000,
    ...o,
  });
  const hp = (id: string, nama: string) => repo.tambahPerangkat(perangkatBaru({ id, nama_panggilan: nama }));
  const peristiwaJenis = (jenis: string) =>
    repo.peristiwaTerbaru("sesi0001", 50).filter((p) => p.jenis === jenis);
  beforeEach(() => {
    repo.buatSesi(sesiBaru());
    hp("hp000001", "Aaa");
    hp("hp000002", "Bbb");
  });

  it("buatTantangan menyimpan baris berstatus berjalan dan satu peristiwa tantangan_mulai", () => {
    repo.buatTantangan(tantanganBaru());
    expect(repo.ambilTantangan("tant0001")).toEqual({
      ...tantanganBaru(),
      status: "berjalan",
      berhasil: null,
    });
    const [p] = peristiwaJenis("tantangan_mulai");
    expect(peristiwaJenis("tantangan_mulai")).toHaveLength(1);
    expect(p!.waktu).toBe(5000);
    expect(JSON.parse(p!.detail!)).toEqual({ id: "tant0001", jenis: "lompat_n", target: 10 });
  });

  it("buatTantangan yang gagal tidak meninggalkan peristiwa (satu transaksi)", () => {
    expect(() => repo.buatTantangan(tantanganBaru({ target: 0 }))).toThrow();
    expect(jumlah("tantangan")).toBe(0);
    expect(peristiwaJenis("tantangan_mulai")).toHaveLength(0);
  });

  it("akhiriTantangan menulis status, berhasil, waktu berakhir, hasil, dan peristiwa tantangan_selesai", () => {
    repo.buatTantangan(tantanganBaru({ jenis: "langkah_n" }));
    const ok = repo.akhiriTantangan(
      "tant0001",
      { status: "selesai", berhasil: true, waktu: 12000 },
      [
        { perangkat_id: "hp000001", progres: 10, selesai_pada: 11000, peringkat: 1 },
        { perangkat_id: "hp000002", progres: 4, selesai_pada: null, peringkat: null },
      ],
    );
    expect(ok).toBe(true);
    const t = repo.ambilTantangan("tant0001")!;
    expect(t.status).toBe("selesai");
    expect(t.berhasil).toBe(1);
    expect(t.berakhir_pada).toBe(12000);
    expect(repo.hasilTantangan("tant0001")).toEqual([
      { perangkat_id: "hp000001", progres: 10, selesai_pada: 11000, peringkat: 1 },
      { perangkat_id: "hp000002", progres: 4, selesai_pada: null, peringkat: null },
    ]);
    const [p] = peristiwaJenis("tantangan_selesai");
    expect(p!.waktu).toBe(12000);
    expect(JSON.parse(p!.detail!)).toEqual({ id: "tant0001", status: "selesai", berhasil: true });
  });

  it("berhasil=false disimpan 0 dan berhasil=null disimpan null", () => {
    repo.buatTantangan(tantanganBaru());
    repo.buatTantangan(tantanganBaru({ id: "tant0002" }));
    // hanya satu sesi aktif, tantangan kedua memang boleh ada di DB (aturan K5 ada di mesin)
    repo.akhiriTantangan("tant0001", { status: "selesai", berhasil: false, waktu: 9000 }, []);
    repo.akhiriTantangan("tant0002", { status: "batal", berhasil: null, waktu: 9000 }, []);
    expect(repo.ambilTantangan("tant0001")!.berhasil).toBe(0);
    expect(repo.ambilTantangan("tant0002")!.berhasil).toBeNull();
    expect(repo.ambilTantangan("tant0002")!.status).toBe("batal");
  });

  it("akhiriTantangan hanya berhasil sekali; panggilan kedua false dan tidak menimpa apa pun", () => {
    repo.buatTantangan(tantanganBaru());
    const hasil = [{ perangkat_id: "hp000001", progres: 3, selesai_pada: null, peringkat: null }];
    expect(repo.akhiriTantangan("tant0001", { status: "selesai", berhasil: null, waktu: 8000 }, hasil)).toBe(true);
    expect(
      repo.akhiriTantangan(
        "tant0001",
        { status: "batal", berhasil: null, waktu: 9000 },
        [{ perangkat_id: "hp000001", progres: 99, selesai_pada: 1, peringkat: 1 }],
      ),
    ).toBe(false);
    expect(repo.ambilTantangan("tant0001")!.status).toBe("selesai");
    expect(repo.ambilTantangan("tant0001")!.berakhir_pada).toBe(8000);
    expect(repo.hasilTantangan("tant0001")).toEqual(hasil);
    expect(peristiwaJenis("tantangan_selesai")).toHaveLength(1);
  });

  it("akhiriTantangan untuk id yang tidak ada mengembalikan false", () => {
    expect(repo.akhiriTantangan("tidakada", { status: "batal", berhasil: null, waktu: 1 }, [])).toBe(false);
    expect(peristiwaJenis("tantangan_selesai")).toHaveLength(0);
  });

  it("hasil perangkat yang sudah dicabut tidak ditulis (S2)", () => {
    repo.buatTantangan(tantanganBaru());
    repo.cabutPerangkat("hp000002", 6000);
    repo.akhiriTantangan(
      "tant0001",
      { status: "selesai", berhasil: null, waktu: 9000 },
      [
        { perangkat_id: "hp000001", progres: 5, selesai_pada: null, peringkat: null },
        { perangkat_id: "hp000002", progres: 7, selesai_pada: null, peringkat: null },
      ],
    );
    expect(repo.hasilTantangan("tant0001").map((h) => h.perangkat_id)).toEqual(["hp000001"]);
  });

  it("simpanHasilTantangan untuk perangkat yang dicabut tidak menulis apa-apa dan tidak error", () => {
    repo.buatTantangan(tantanganBaru());
    repo.cabutPerangkat("hp000002", 6000);
    repo.simpanHasilTantangan("tant0001", { perangkat_id: "hp000002", progres: 10, selesai_pada: 7000, peringkat: 1 });
    expect(repo.hasilTantangan("tant0001")).toEqual([]);
  });

  it("simpanHasilTantangan memperbarui baris yang sudah ada (upsert), bukan menggandakan", () => {
    repo.buatTantangan(tantanganBaru());
    repo.simpanHasilTantangan("tant0001", { perangkat_id: "hp000001", progres: 10, selesai_pada: 7000, peringkat: 1 });
    repo.simpanHasilTantangan("tant0001", { perangkat_id: "hp000001", progres: 10, selesai_pada: 7500, peringkat: 2 });
    expect(repo.hasilTantangan("tant0001")).toEqual([
      { perangkat_id: "hp000001", progres: 10, selesai_pada: 7500, peringkat: 2 },
    ]);
  });

  it("hasil yang sudah disimpan saat HP selesai ditimpa hasil akhir tantangan", () => {
    repo.buatTantangan(tantanganBaru());
    repo.simpanHasilTantangan("tant0001", { perangkat_id: "hp000001", progres: 10, selesai_pada: 7000, peringkat: 1 });
    repo.akhiriTantangan(
      "tant0001",
      { status: "selesai", berhasil: null, waktu: 9000 },
      [{ perangkat_id: "hp000001", progres: 10, selesai_pada: 7000, peringkat: 1 }],
    );
    expect(repo.hasilTantangan("tant0001")).toHaveLength(1);
  });

  it("R-1: hasil perangkat yang selesai lalu dicabut dihapus saat tantangan berakhir, peringkat sisanya tidak diurut ulang", () => {
    hp("hp000003", "Ccc");
    repo.buatTantangan(tantanganBaru());
    repo.simpanHasilTantangan("tant0001", { perangkat_id: "hp000001", progres: 10, selesai_pada: 6000, peringkat: 1 });
    repo.simpanHasilTantangan("tant0001", { perangkat_id: "hp000002", progres: 10, selesai_pada: 6500, peringkat: 2 });
    repo.simpanHasilTantangan("tant0001", { perangkat_id: "hp000003", progres: 10, selesai_pada: 7000, peringkat: 3 });
    repo.cabutPerangkat("hp000002", 8000);
    expect(repo.akhiriTantangan("tant0001", { status: "selesai", berhasil: null, waktu: 9000 }, [])).toBe(true);
    expect(repo.hasilTantangan("tant0001")).toEqual([
      { perangkat_id: "hp000001", progres: 10, selesai_pada: 6000, peringkat: 1 },
      { perangkat_id: "hp000003", progres: 10, selesai_pada: 7000, peringkat: 3 },
    ]);
  });

  it("R-1: tantangan yang sudah tidak berjalan tidak menghapus apa pun saat akhiriTantangan dipanggil lagi", () => {
    repo.buatTantangan(tantanganBaru());
    repo.simpanHasilTantangan("tant0001", { perangkat_id: "hp000002", progres: 10, selesai_pada: 6500, peringkat: 1 });
    expect(repo.akhiriTantangan("tant0001", { status: "selesai", berhasil: null, waktu: 9000 }, [])).toBe(true);
    repo.cabutPerangkat("hp000002", 9500);
    expect(repo.akhiriTantangan("tant0001", { status: "batal", berhasil: null, waktu: 9800 }, [])).toBe(false);
    expect(repo.hasilTantangan("tant0001")).toHaveLength(1);
  });

  it("R-1: penghapusan hanya menyentuh tantangan yang diakhiri, bukan tantangan lain", () => {
    repo.buatTantangan(tantanganBaru());
    repo.buatTantangan(tantanganBaru({ id: "tant0002" }));
    repo.simpanHasilTantangan("tant0002", { perangkat_id: "hp000002", progres: 10, selesai_pada: 6500, peringkat: 1 });
    repo.cabutPerangkat("hp000002", 8000);
    repo.akhiriTantangan("tant0001", { status: "selesai", berhasil: null, waktu: 9000 }, []);
    expect(repo.hasilTantangan("tant0002")).toHaveLength(1);
  });

  describe("R-5: perangkat harus milik sesi tantangan", () => {
    beforeEach(() => {
      buatSesiSelesai("sesi0002", "XYZ789", "Kelas lain", 100);
      repo.tambahPerangkat(perangkatBaru({ id: "hp000009", sesi_id: "sesi0002", nama_panggilan: "Asing" }));
    });

    it("simpanHasilTantangan untuk perangkat dari sesi lain tidak menulis apa-apa", () => {
      repo.buatTantangan(tantanganBaru());
      repo.simpanHasilTantangan("tant0001", { perangkat_id: "hp000009", progres: 10, selesai_pada: 7000, peringkat: 1 });
      expect(repo.hasilTantangan("tant0001")).toEqual([]);
    });

    it("akhiriTantangan juga tidak menulis hasil perangkat dari sesi lain, tetapi menulis yang sesinya cocok", () => {
      repo.buatTantangan(tantanganBaru());
      repo.akhiriTantangan("tant0001", { status: "selesai", berhasil: null, waktu: 9000 }, [
        { perangkat_id: "hp000009", progres: 5, selesai_pada: null, peringkat: null },
        { perangkat_id: "hp000001", progres: 5, selesai_pada: null, peringkat: null },
      ]);
      expect(repo.hasilTantangan("tant0001").map((h) => h.perangkat_id)).toEqual(["hp000001"]);
    });

    it("perangkat dari sesi yang sama tetap ditulis", () => {
      repo.buatTantangan(tantanganBaru());
      repo.simpanHasilTantangan("tant0001", { perangkat_id: "hp000001", progres: 10, selesai_pada: 7000, peringkat: 1 });
      expect(repo.hasilTantangan("tant0001")).toHaveLength(1);
    });
  });

  it("batalkanTantanganBerjalan mengubah semua yang berjalan menjadi batal dan mengembalikan jumlahnya", () => {
    repo.buatTantangan(tantanganBaru());
    repo.buatTantangan(tantanganBaru({ id: "tant0002" }));
    repo.buatTantangan(tantanganBaru({ id: "tant0003" }));
    repo.akhiriTantangan("tant0003", { status: "selesai", berhasil: null, waktu: 7000 }, []);
    expect(repo.batalkanTantanganBerjalan(20000)).toBe(2);
    expect(repo.ambilTantangan("tant0001")!.status).toBe("batal");
    expect(repo.ambilTantangan("tant0002")!.status).toBe("batal");
    // yang sudah selesai tidak disentuh
    expect(repo.ambilTantangan("tant0003")!.status).toBe("selesai");
    expect(repo.ambilTantangan("tant0003")!.berakhir_pada).toBe(7000);
  });

  it("batalkanTantanganBerjalan tidak memajukan waktu berakhir melewati jadwal semula", () => {
    repo.buatTantangan(tantanganBaru({ berakhir_pada: 35000 }));
    repo.batalkanTantanganBerjalan(99999);
    expect(repo.ambilTantangan("tant0001")!.berakhir_pada).toBe(35000);
  });

  it("batalkanTantanganBerjalan memakai waktu sekarang bila lebih awal dari jadwal", () => {
    repo.buatTantangan(tantanganBaru({ berakhir_pada: 35000 }));
    repo.batalkanTantanganBerjalan(10000);
    expect(repo.ambilTantangan("tant0001")!.berakhir_pada).toBe(10000);
  });

  it("batalkanTantanganBerjalan tanpa tantangan berjalan mengembalikan 0", () => {
    expect(repo.batalkanTantanganBerjalan(1)).toBe(0);
  });
});

describe("repositori: keluarkanPerangkat (3.8d, satu transaksi)", () => {
  const hp = (id: string, o: Partial<PerangkatBaru> = {}) =>
    repo.tambahPerangkat(perangkatBaru({ id, nama_panggilan: `Nama ${id}`, ...o }));
  const dikeluarkan = (sesi = "sesi0001") =>
    repo.peristiwaTerbaru(sesi, 100).filter((e) => e.jenis === "dikeluarkan");

  beforeEach(() => {
    repo.buatSesi(sesiBaru());
  });

  it("daftar kosong mengembalikan daftar kosong tanpa mengubah apa pun", () => {
    hp("hp000001");
    expect(repo.keluarkanPerangkat("sesi0001", [], 5000)).toEqual([]);
    expect(repo.ambilPerangkat("hp000001")!.dicabut_pada).toBeNull();
    expect(dikeluarkan()).toEqual([]);
  });

  it("mencabut tiap HP, membuatnya offline, dan mencatat tepat satu peristiwa dikeluarkan per HP", () => {
    hp("hp000001");
    hp("hp000002");
    repo.perbaruiStatusPerangkat("hp000001", "online", 10);
    expect(repo.keluarkanPerangkat("sesi0001", ["hp000002", "hp000001"], 5000)).toEqual(["hp000002", "hp000001"]);
    for (const id of ["hp000001", "hp000002"]) {
      const p = repo.ambilPerangkat(id)!;
      expect(p.dicabut_pada).toBe(5000);
      expect(p.status).toBe("offline");
    }
    const ev = dikeluarkan();
    expect(ev).toHaveLength(2);
    expect(ev.map((e) => e.perangkat_id).sort()).toEqual(["hp000001", "hp000002"]);
    expect(ev.every((e) => e.waktu === 5000)).toBe(true);
  });

  it("HP yang sudah dicabut dilewati: tidak masuk hasil, waktu cabut lama tetap, tanpa peristiwa baru", () => {
    hp("hp000001");
    hp("hp000002");
    repo.cabutPerangkat("hp000001", 3000);
    expect(repo.keluarkanPerangkat("sesi0001", ["hp000001", "hp000002"], 5000)).toEqual(["hp000002"]);
    expect(repo.ambilPerangkat("hp000001")!.dicabut_pada).toBe(3000);
    expect(dikeluarkan().map((e) => e.perangkat_id)).toEqual(["hp000002"]);
  });

  it("dipanggil dua kali: kali kedua tidak mencabut apa pun dan tidak menambah peristiwa", () => {
    hp("hp000001");
    expect(repo.keluarkanPerangkat("sesi0001", ["hp000001"], 5000)).toEqual(["hp000001"]);
    expect(repo.keluarkanPerangkat("sesi0001", ["hp000001"], 6000)).toEqual([]);
    expect(dikeluarkan()).toHaveLength(1);
    expect(repo.ambilPerangkat("hp000001")!.dicabut_pada).toBe(5000);
  });

  it("ID yang tidak ada dilewati tanpa galat", () => {
    hp("hp000001");
    expect(repo.keluarkanPerangkat("sesi0001", ["hantu0001", "hp000001"], 5000)).toEqual(["hp000001"]);
    expect(dikeluarkan()).toHaveLength(1);
  });

  it("HP milik sesi lain TIDAK dicabut dan tidak dicatat, walau ID-nya ikut dalam daftar", () => {
    buatSesiSelesai("sesi0002", "XYZ789", "Lain", 5);
    hp("hp000001");
    hp("hp000009", { sesi_id: "sesi0002" });
    repo.perbaruiStatusPerangkat("hp000009", "online", 10);
    expect(repo.keluarkanPerangkat("sesi0001", ["hp000009", "hp000001"], 5000)).toEqual(["hp000001"]);
    expect(repo.ambilPerangkat("hp000009")!.dicabut_pada).toBeNull();
    expect(repo.ambilPerangkat("hp000009")!.status).toBe("online");
    expect(dikeluarkan("sesi0002")).toEqual([]);
    expect(dikeluarkan("sesi0001").map((e) => e.perangkat_id)).toEqual(["hp000001"]);
  });

  it("galat di tengah (peristiwa gagal dicatat): semua dibatalkan, tidak ada yang dicabut dan tidak ada peristiwa", () => {
    hp("hp000001");
    hp("hp000002");
    hp("hp000003");
    // HP ketiga membuat pencatatan peristiwa gagal, setelah dua HP pertama berhasil dicabut.
    db.exec(
      `CREATE TRIGGER gagal_di_hp3 BEFORE INSERT ON peristiwa
       WHEN NEW.perangkat_id = 'hp000003'
       BEGIN SELECT RAISE(ABORT, 'gagal sengaja'); END`,
    );
    expect(() => repo.keluarkanPerangkat("sesi0001", ["hp000001", "hp000002", "hp000003"], 5000)).toThrow(
      /gagal sengaja/,
    );
    for (const id of ["hp000001", "hp000002", "hp000003"]) {
      expect(repo.ambilPerangkat(id)!.dicabut_pada, id).toBeNull();
    }
    expect(dikeluarkan()).toEqual([]);
    // setelah pemicu dibuang, ulangi berhasil seperti biasa
    db.exec("DROP TRIGGER gagal_di_hp3");
    expect(repo.keluarkanPerangkat("sesi0001", ["hp000001", "hp000002", "hp000003"], 6000)).toHaveLength(3);
    expect(dikeluarkan()).toHaveLength(3);
  });
});

describe("repositori: perangkat virtual (3.9a)", () => {
  const TOKEN = "virtual";
  const ids = (awal: number, n: number) =>
    Array.from({ length: n }, (_, i) => `vir${String(awal + i).padStart(5, "0")}`);
  const peristiwa = (jenis: string, sesi = "sesi0001") =>
    repo.peristiwaTerbaru(sesi, 100).filter((e) => e.jenis === jenis);
  const hpAktif = (id: string, nama: string) =>
    repo.tambahPerangkat(perangkatBaru({ id, nama_panggilan: nama }));

  beforeEach(() => {
    repo.buatSesi(sesiBaru());
  });

  it("namaVirtual memberi nomor 4 digit dan kerangkaVirtual memakai awalan virtual:", () => {
    expect(namaVirtual(1)).toBe("sim-0001");
    expect(namaVirtual(1000)).toBe("sim-1000");
    expect(namaVirtual(12345)).toBe("sim-12345");
    expect(kerangkaVirtual("abc")).toBe("virtual:abc");
  });

  it("tambahVirtual membuat baris bernomor berurutan berjenis virtual, platform sim, tanpa login", () => {
    repo.tambahVirtual("sesi0001", ids(1, 3), TOKEN, 5000);
    const semua = repo.idVirtualAktif("sesi0001");
    expect(semua).toEqual(ids(1, 3));
    const p = semua.map((id) => repo.ambilPerangkat(id)!);
    expect(p.map((x) => x.nama_panggilan)).toEqual(["sim-0001", "sim-0002", "sim-0003"]);
    expect(p.every((x) => x.jenis === "virtual" && x.platform === "sim")).toBe(true);
    expect(p.every((x) => x.token_hash === TOKEN && x.bergabung_pada === 5000)).toBe(true);
    expect(p.every((x) => x.status === "offline" && x.dicabut_pada === null)).toBe(true);
  });

  it("mencatat tepat SATU peristiwa gabung tanpa perangkat dengan jumlah yang benar", () => {
    repo.tambahVirtual("sesi0001", ids(1, 50), TOKEN, 5000);
    const ev = peristiwa("gabung");
    expect(ev).toHaveLength(1);
    expect(ev[0]!.perangkat_id).toBeNull();
    expect(ev[0]!.waktu).toBe(5000);
    expect(JSON.parse(ev[0]!.detail!)).toEqual({ jenis: "virtual", jumlah: 50 });
  });

  it("daftar kosong tidak membuat baris maupun peristiwa", () => {
    repo.tambahVirtual("sesi0001", [], TOKEN, 5000);
    expect(repo.idVirtualAktif("sesi0001")).toEqual([]);
    expect(peristiwa("gabung")).toEqual([]);
  });

  it("satu elemen: nama sim-0001 dan satu peristiwa berjumlah 1", () => {
    repo.tambahVirtual("sesi0001", ["vir00001"], TOKEN, 5000);
    expect(repo.ambilPerangkat("vir00001")!.nama_panggilan).toBe("sim-0001");
    expect(JSON.parse(peristiwa("gabung")[0]!.detail!).jumlah).toBe(1);
  });

  it("gagal di tengah: tidak ada baris dan tidak ada peristiwa tersisa (transaksi dibatalkan)", () => {
    // id kembar di urutan ketiga membuat INSERT gagal (kunci utama) setelah dua baris masuk
    expect(() => repo.tambahVirtual("sesi0001", ["vir00001", "vir00002", "vir00001"], TOKEN, 5000)).toThrow();
    expect(repo.idVirtualAktif("sesi0001")).toEqual([]);
    expect(repo.hitungPerangkat("sesi0001", "virtual")).toBe(0);
    expect(peristiwa("gabung")).toEqual([]);
  });

  it("gagal mencatat peristiwa juga membatalkan semua baris perangkat", () => {
    db.exec(
      `CREATE TRIGGER gagal_gabung BEFORE INSERT ON peristiwa
       BEGIN SELECT RAISE(ABORT, 'gagal sengaja'); END`,
    );
    expect(() => repo.tambahVirtual("sesi0001", ids(1, 5), TOKEN, 5000)).toThrow(/gagal sengaja/);
    expect(repo.hitungPerangkat("sesi0001", "virtual")).toBe(0);
  });

  it("nomor terus naik setelah penghapusan: tidak memakai ulang sim-0001", () => {
    repo.tambahVirtual("sesi0001", ids(1, 2), TOKEN, 5000);
    repo.hapusVirtual("sesi0001", 6000);
    repo.tambahVirtual("sesi0001", ids(3, 2), TOKEN, 7000);
    const nama = repo.idVirtualAktif("sesi0001").map((id) => repo.ambilPerangkat(id)!.nama_panggilan);
    expect(nama).toEqual(["sim-0003", "sim-0004"]);
  });

  it("tambah kedua kali melanjutkan nomor dan tidak bentrok dengan yang sudah ada", () => {
    repo.tambahVirtual("sesi0001", ids(1, 2), TOKEN, 5000);
    repo.tambahVirtual("sesi0001", ids(3, 2), TOKEN, 5001);
    expect(repo.idVirtualAktif("sesi0001")).toEqual(ids(1, 4));
    expect(repo.ambilPerangkat("vir00004")!.nama_panggilan).toBe("sim-0004");
  });

  it("penomoran dihitung per sesi dan HP tidak ikut dihitung", () => {
    buatSesiSelesai("sesi0002", "XYZ789", "Lain", 10);
    hpAktif("hp000001", "Budi");
    repo.tambahVirtual("sesi0002", ["vir20001"], TOKEN, 5000);
    repo.tambahVirtual("sesi0001", ["vir00001"], TOKEN, 5000);
    expect(repo.ambilPerangkat("vir20001")!.nama_panggilan).toBe("sim-0001");
    expect(repo.ambilPerangkat("vir00001")!.nama_panggilan).toBe("sim-0001");
  });

  it("kerangka virtual tidak bentrok dengan HP bernama 'virtual' atau 'sim-0001'", () => {
    hpAktif("hp000001", "virtual");
    hpAktif("hp000002", "sim-0001");
    expect(() => repo.tambahVirtual("sesi0001", ids(1, 3), TOKEN, 5000)).not.toThrow();
    expect(repo.idVirtualAktif("sesi0001")).toHaveLength(3);
    expect(repo.ambilPerangkat("hp000001")!.nama_panggilan).toBe("virtual");
  });

  it("idVirtualAktif tidak memuat HP, yang sudah dicabut, atau milik sesi lain", () => {
    buatSesiSelesai("sesi0002", "XYZ789", "Lain", 10);
    hpAktif("hp000001", "Budi");
    repo.tambahVirtual("sesi0001", ids(1, 2), TOKEN, 5000);
    repo.tambahVirtual("sesi0002", ["vir20001"], TOKEN, 5000);
    repo.cabutPerangkat("vir00002", 5500);
    expect(repo.idVirtualAktif("sesi0001")).toEqual(["vir00001"]);
    expect(repo.idVirtualAktif("sesi0002")).toEqual(["vir20001"]);
    expect(repo.idVirtualAktif("tidak-ada")).toEqual([]);
  });

  it("hapusVirtual mencabut semua virtual aktif sesi itu, offline, dan mengembalikan ID-nya", () => {
    repo.tambahVirtual("sesi0001", ids(1, 3), TOKEN, 5000);
    repo.perbaruiStatusPerangkat("vir00001", "online", 10);
    expect(repo.hapusVirtual("sesi0001", 6000)).toEqual(ids(1, 3));
    for (const id of ids(1, 3)) {
      const p = repo.ambilPerangkat(id)!;
      expect(p.dicabut_pada).toBe(6000);
      expect(p.status).toBe("offline");
    }
    expect(repo.idVirtualAktif("sesi0001")).toEqual([]);
  });

  it("hapusVirtual mencatat SATU peristiwa dikeluarkan tanpa perangkat dengan jumlah benar", () => {
    repo.tambahVirtual("sesi0001", ids(1, 4), TOKEN, 5000);
    repo.hapusVirtual("sesi0001", 6000);
    const ev = peristiwa("dikeluarkan");
    expect(ev).toHaveLength(1);
    expect(ev[0]!.perangkat_id).toBeNull();
    expect(ev[0]!.waktu).toBe(6000);
    expect(JSON.parse(ev[0]!.detail!)).toEqual({ jenis: "virtual", jumlah: 4 });
  });

  it("hapusVirtual tanpa virtual aktif: hasil kosong dan tidak ada peristiwa", () => {
    expect(repo.hapusVirtual("sesi0001", 6000)).toEqual([]);
    expect(peristiwa("dikeluarkan")).toEqual([]);
    // dua kali berturut-turut: panggilan kedua juga tidak mencatat apa-apa
    repo.tambahVirtual("sesi0001", ids(1, 2), TOKEN, 5000);
    expect(repo.hapusVirtual("sesi0001", 6000)).toHaveLength(2);
    expect(repo.hapusVirtual("sesi0001", 7000)).toEqual([]);
    expect(peristiwa("dikeluarkan")).toHaveLength(1);
  });

  it("hapusVirtual tidak menyentuh HP sesi yang sama maupun virtual sesi lain", () => {
    buatSesiSelesai("sesi0002", "XYZ789", "Lain", 10);
    hpAktif("hp000001", "Budi");
    repo.perbaruiStatusPerangkat("hp000001", "online", 10);
    repo.tambahVirtual("sesi0001", ids(1, 2), TOKEN, 5000);
    repo.tambahVirtual("sesi0002", ["vir20001"], TOKEN, 5000);
    repo.hapusVirtual("sesi0001", 6000);
    const hp = repo.ambilPerangkat("hp000001")!;
    expect(hp.dicabut_pada).toBeNull();
    expect(hp.status).toBe("online");
    const lain = repo.ambilPerangkat("vir20001")!;
    expect(lain.dicabut_pada).toBeNull();
    expect(peristiwa("dikeluarkan", "sesi0002")).toEqual([]);
  });

  it("hapusVirtual tidak mengubah waktu cabut virtual yang sudah dicabut lebih dulu", () => {
    repo.tambahVirtual("sesi0001", ids(1, 2), TOKEN, 5000);
    repo.cabutPerangkat("vir00001", 5500);
    expect(repo.hapusVirtual("sesi0001", 6000)).toEqual(["vir00002"]);
    expect(repo.ambilPerangkat("vir00001")!.dicabut_pada).toBe(5500);
    expect(JSON.parse(peristiwa("dikeluarkan")[0]!.detail!).jumlah).toBe(1);
  });

  it("hitungPerangkat jenis virtual tetap menghitung baris yang sudah dihapus, hitungPerangkatAktif tidak", () => {
    repo.tambahVirtual("sesi0001", ids(1, 3), TOKEN, 5000);
    repo.hapusVirtual("sesi0001", 6000);
    repo.tambahVirtual("sesi0001", ids(4, 2), TOKEN, 7000);
    expect(repo.hitungPerangkat("sesi0001", "virtual")).toBe(5);
    expect(repo.hitungPerangkatAktif("sesi0001", "virtual")).toBe(2);
    expect(repo.hitungPerangkatAktif("sesi0001", "hp")).toBe(0);
  });
});

describe("repositori: riwayat (3.9c, P5)", () => {
  // Sesi mulai 1000 ms; kotak 60 dtk = 60 000 ms; 3 kotak → akhir 181 000.
  const RENTANG = { mulai: 1000, akhir: 181_000, lebarMs: 60_000, jumlahKotak: 3 };
  const siapkanRiwayat = () => {
    siapkan(); // sesi0001 + HP perang0001 "Budi"
    repo.tambahPerangkat(perangkatBaru({ id: "perang0002", nama_panggilan: "Rina" }));
  };
  let seq = 0;
  const j = (o: Partial<BarisJendela>) => jendela({ seq: ++seq, ...o });

  it("sesi tanpa jendela → daftar kosong", () => {
    siapkanRiwayat();
    expect(repo.riwayatJendela("sesi0001", RENTANG)).toEqual([]);
  });

  it("mengelompokkan per kotak: aktivitas, perangkat berbeda, jumlah, byte, rata-rata latensi", () => {
    siapkanRiwayat();
    repo.sisipkanBanyakJendela([
      j({ diterima_pada: 1000, aktivitas: "jalan", langkah: 4, bytes_mentah: 100, bytes_terkirim: 10, latensi_ms: 10 }),
      j({ diterima_pada: 30_000, aktivitas: "jalan", langkah: 5, bytes_mentah: 200, bytes_terkirim: 20, latensi_ms: 20 }),
      j({ perangkat_id: "perang0002", diterima_pada: 60_999, aktivitas: "lompat", lompatan: 2, latensi_ms: null }),
      // kotak 1 (mulai tepat di 61 000)
      j({ diterima_pada: 61_000, aktivitas: "lari", langkah: 6, latensi_ms: 7 }),
      j({ diterima_pada: 61_500, aktivitas: "tidak_diketahui", latensi_ms: 8 }),
    ]);
    const hasil = repo.riwayatJendela("sesi0001", RENTANG);
    expect(hasil).toEqual([
      {
        kotak: 0, diam: 0, jalan: 2, lari: 0, lompat: 1, tidak_diketahui: 0,
        perangkat: 2, langkah: 9, lompatan: 2, pesan: 3,
        bytes_mentah: 300, bytes_terkirim: 130, latensi_rata: 15,
      },
      {
        kotak: 1, diam: 0, jalan: 0, lari: 1, lompat: 0, tidak_diketahui: 1,
        perangkat: 1, langkah: 6, lompatan: 0, pesan: 2,
        bytes_mentah: 0, bytes_terkirim: 200, latensi_rata: 7.5,
      },
    ]);
  });

  it("kotak tanpa latensi sama sekali → latensi_rata null", () => {
    siapkanRiwayat();
    repo.sisipkanBanyakJendela([j({ diterima_pada: 5000, latensi_ms: null })]);
    expect(repo.riwayatJendela("sesi0001", RENTANG)[0]!.latensi_rata).toBeNull();
  });

  it("jendela tepat di ujung rentang masuk kotak terakhir; di luar rentang tidak ikut", () => {
    siapkanRiwayat();
    repo.sisipkanBanyakJendela([
      j({ diterima_pada: 999 }), // sebelum awal
      j({ diterima_pada: 181_000, aktivitas: "lari" }), // tepat di akhir → kotak 2
      j({ diterima_pada: 181_001 }), // sesudah akhir
    ]);
    const hasil = repo.riwayatJendela("sesi0001", RENTANG);
    expect(hasil.map((k) => [k.kotak, k.pesan, k.lari])).toEqual([[2, 1, 1]]);
  });

  it("HP yang dikeluarkan tidak ikut, juga jendela lamanya", () => {
    siapkanRiwayat();
    repo.sisipkanBanyakJendela([
      j({ diterima_pada: 5000 }),
      j({ perangkat_id: "perang0002", diterima_pada: 5000, langkah: 3, aktivitas: "jalan" }),
    ]);
    repo.cabutPerangkat("perang0002", 9000);
    const hasil = repo.riwayatJendela("sesi0001", RENTANG);
    expect(hasil).toHaveLength(1);
    expect(hasil[0]).toMatchObject({ perangkat: 1, pesan: 1, langkah: 0, jalan: 0 });
  });

  it("perangkat virtual tidak ikut walau jendelanya tersimpan (SIMPAN_VIRTUAL=1)", () => {
    siapkanRiwayat();
    repo.tambahVirtual("sesi0001", ["virt00000001"], "virtual", 3000);
    repo.sisipkanBanyakJendela([
      j({ perangkat_id: "virt00000001", diterima_pada: 5000, langkah: 7 }),
      j({ diterima_pada: 5000, langkah: 1 }),
    ]);
    const hasil = repo.riwayatJendela("sesi0001", RENTANG);
    expect(hasil[0]).toMatchObject({ perangkat: 1, pesan: 1, langkah: 1 });
  });

  it("jendela sesi lain tidak bocor", () => {
    siapkanRiwayat();
    buatSesiSelesai("sesi0002", "XYZ789", "Lain", 1000, 200_000);
    repo.tambahPerangkat(perangkatBaru({ id: "perang0009", sesi_id: "sesi0002", nama_panggilan: "Lain" }));
    repo.sisipkanBanyakJendela([j({ sesi_id: "sesi0002", perangkat_id: "perang0009", diterima_pada: 5000 })]);
    expect(repo.riwayatJendela("sesi0001", RENTANG)).toEqual([]);
    expect(repo.riwayatJendela("sesi0002", RENTANG)).toHaveLength(1);
  });

  it("ID sesi berisi SQL diperlakukan sebagai data biasa", () => {
    siapkanRiwayat();
    repo.sisipkanBanyakJendela([j({ diterima_pada: 5000 })]);
    expect(repo.riwayatJendela("' OR 1=1 --", RENTANG)).toEqual([]);
  });

  it("dari: hanya jendela sejak `dari`, indeks kotak tetap dihitung dari `mulai`", () => {
    siapkanRiwayat();
    repo.sisipkanBanyakJendela([
      j({ diterima_pada: 5000 }),
      j({ diterima_pada: 60_999 }),
      j({ diterima_pada: 61_000 }),
      j({ diterima_pada: 125_000 }),
    ]);
    const hasil = repo.riwayatJendela("sesi0001", RENTANG, 61_000);
    expect(hasil.map((k) => [k.kotak, k.pesan])).toEqual([[1, 1], [2, 1]]);
    expect(repo.riwayatJendela("sesi0001", RENTANG).map((k) => k.pesan)).toEqual([2, 1, 1]);
  });

  it("tantanganSesi: hanya sesi ini, urut waktu mulai", () => {
    siapkanRiwayat();
    buatSesiSelesai("sesi0002", "XYZ789", "Lain", 1000);
    repo.buatTantangan({ id: "tant0002", sesi_id: "sesi0001", jenis: "langkah_n", target: 20, mulai_pada: 90_000, berakhir_pada: 120_000 });
    repo.buatTantangan({ id: "tant0001", sesi_id: "sesi0001", jenis: "lompat_n", target: 5, mulai_pada: 10_000, berakhir_pada: 40_000 });
    repo.buatTantangan({ id: "tant0009", sesi_id: "sesi0002", jenis: "lompat_n", target: 5, mulai_pada: 10_000, berakhir_pada: 40_000 });
    expect(repo.tantanganSesi("sesi0001").map((t) => t.id)).toEqual(["tant0001", "tant0002"]);
  });
});
