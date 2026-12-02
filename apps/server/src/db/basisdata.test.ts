import { afterEach, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import {
  bacaMigrasi,
  bukaBasisData,
  hapusSesiKedaluwarsa,
  jalankanMigrasi,
  type BasisData,
  type Migrasi,
} from "./basisdata.js";

const folderSementara: string[] = [];
const dbTerbuka: BasisData[] = [];

function buatFolder(): string {
  const f = mkdtempSync(join(tmpdir(), "iot-db-"));
  folderSementara.push(f);
  return f;
}
function buka(lokasi: string): BasisData {
  const db = bukaBasisData(lokasi);
  dbTerbuka.push(db);
  return db;
}
function dbKosong(): BasisData {
  const db = new Database(":memory:");
  dbTerbuka.push(db);
  return db;
}

afterEach(() => {
  for (const db of dbTerbuka.splice(0)) if (db.open) db.close();
  for (const f of folderSementara.splice(0)) rmSync(f, { recursive: true, force: true });
});

const namaTabel = (db: BasisData): string[] =>
  (db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as {
    name: string;
  }[]).map((r) => r.name);

describe("migrasi 001_awal.sql", () => {
  it("membuat enam tabel dan empat indeks", () => {
    const db = buka(":memory:");
    expect(namaTabel(db)).toEqual(
      ["hasil_tantangan", "jendela_aktivitas", "perangkat", "peristiwa", "sesi", "tantangan"],
    );
    const indeks = (db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name LIKE 'idx_%' ORDER BY name").all() as {
      name: string;
    }[]).map((r) => r.name);
    expect(indeks).toEqual([
      "idx_jendela_perangkat_waktu",
      "idx_jendela_sesi_waktu",
      "idx_perangkat_sesi", // migrasi 003 (pengganti UNIQUE sesi_id+nama_panggilan)
      "idx_peristiwa_sesi_waktu",
      "idx_tantangan_sesi",
    ]);
  });
});

describe("bacaMigrasi", () => {
  it("membaca migrasi bawaan dimulai dari nomor 1", () => {
    const daftar = bacaMigrasi();
    expect(daftar.length).toBeGreaterThanOrEqual(1);
    expect(daftar[0]!.nomor).toBe(1);
    expect(daftar[0]!.nama).toBe("001_awal.sql");
  });
  it("mengurutkan berdasarkan nomor dan mengabaikan berkas yang bukan migrasi", () => {
    const f = buatFolder();
    writeFileSync(join(f, "002_b.sql"), "SELECT 2;");
    writeFileSync(join(f, "001_a.sql"), "SELECT 1;");
    writeFileSync(join(f, "catatan.txt"), "bukan migrasi");
    writeFileSync(join(f, "1_salah.sql"), "SELECT 0;");
    const daftar = bacaMigrasi(f);
    expect(daftar.map((m) => m.nomor)).toEqual([1, 2]);
    expect(daftar[0]!.sql).toBe("SELECT 1;");
  });
  it("folder kosong menghasilkan daftar kosong", () => {
    expect(bacaMigrasi(buatFolder())).toEqual([]);
  });
  it("menolak nomor yang tidak mulai dari 001", () => {
    const f = buatFolder();
    writeFileSync(join(f, "002_b.sql"), "SELECT 2;");
    expect(() => bacaMigrasi(f)).toThrow(/berurutan/);
  });
  it("menolak nomor yang punya celah", () => {
    const f = buatFolder();
    writeFileSync(join(f, "001_a.sql"), "SELECT 1;");
    writeFileSync(join(f, "003_c.sql"), "SELECT 3;");
    expect(() => bacaMigrasi(f)).toThrow(/003_c\.sql/);
  });
  it("menolak nomor ganda", () => {
    const f = buatFolder();
    writeFileSync(join(f, "001_a.sql"), "SELECT 1;");
    writeFileSync(join(f, "001_b.sql"), "SELECT 1;");
    expect(() => bacaMigrasi(f)).toThrow(/berurutan/);
  });
});

describe("jalankanMigrasi", () => {
  const m1: Migrasi = { nomor: 1, nama: "001_a.sql", sql: "CREATE TABLE a (x INTEGER);" };
  const m2: Migrasi = { nomor: 2, nama: "002_b.sql", sql: "CREATE TABLE b (x INTEGER);" };

  it("menjalankan semua migrasi pada DB baru dan menaikkan user_version", () => {
    const db = dbKosong();
    expect(jalankanMigrasi(db, [m1, m2])).toEqual(["001_a.sql", "002_b.sql"]);
    expect(db.pragma("user_version", { simple: true })).toBe(2);
    expect(namaTabel(db)).toEqual(["a", "b"]);
  });
  it("menjalankan tiap file hanya sekali (panggilan kedua tidak melakukan apa-apa)", () => {
    const db = dbKosong();
    jalankanMigrasi(db, [m1]);
    expect(jalankanMigrasi(db, [m1])).toEqual([]);
  });
  it("hanya menjalankan migrasi baru ketika kode bertambah", () => {
    const db = dbKosong();
    jalankanMigrasi(db, [m1]);
    expect(jalankanMigrasi(db, [m1, m2])).toEqual(["002_b.sql"]);
    expect(db.pragma("user_version", { simple: true })).toBe(2);
  });
  it("daftar kosong pada DB baru tidak mengubah apa pun", () => {
    const db = dbKosong();
    expect(jalankanMigrasi(db, [])).toEqual([]);
    expect(db.pragma("user_version", { simple: true })).toBe(0);
  });
  it("migrasi yang gagal di tengah dibatalkan seluruhnya dan versi tidak naik", () => {
    const db = dbKosong();
    const rusak: Migrasi = {
      nomor: 1,
      nama: "001_rusak.sql",
      sql: "CREATE TABLE setengah (x INTEGER); INSERT INTO tidak_ada VALUES (1);",
    };
    expect(() => jalankanMigrasi(db, [rusak])).toThrow();
    expect(namaTabel(db)).toEqual([]);
    expect(db.pragma("user_version", { simple: true })).toBe(0);
  });
  it("migrasi kedua yang gagal tidak membatalkan migrasi pertama yang sudah sukses", () => {
    const db = dbKosong();
    const rusak: Migrasi = { nomor: 2, nama: "002_rusak.sql", sql: "CREATE TABLE c (x); BUKAN SQL;" };
    expect(() => jalankanMigrasi(db, [m1, rusak])).toThrow();
    expect(namaTabel(db)).toEqual(["a"]);
    expect(db.pragma("user_version", { simple: true })).toBe(1);
  });
  it("menolak DB yang versinya lebih baru daripada kode", () => {
    const db = dbKosong();
    db.pragma("user_version = 5");
    expect(() => jalankanMigrasi(db, [m1, m2])).toThrow(/lebih baru/);
    expect(namaTabel(db)).toEqual([]);
  });
});

describe("bukaBasisData", () => {
  it("mengaktifkan foreign_keys dan mengatur busy_timeout", () => {
    const db = buka(":memory:");
    expect(db.pragma("foreign_keys", { simple: true })).toBe(1);
    expect(db.pragma("busy_timeout", { simple: true })).toBe(5000);
    expect(db.pragma("user_version", { simple: true })).toBe(bacaMigrasi().length);
  });
  it("DB di memori tidak memakai mode WAL", () => {
    const db = buka(":memory:");
    expect(db.pragma("journal_mode", { simple: true })).toBe("memory");
  });
  it("DB berkas memakai mode WAL dan membuat folder induk yang belum ada", () => {
    const f = buatFolder();
    const lokasi = join(f, "dalam", "lagi", "data.db");
    const db = buka(lokasi);
    expect(existsSync(lokasi)).toBe(true);
    expect(db.pragma("journal_mode", { simple: true })).toBe("wal");
    expect(db.pragma("foreign_keys", { simple: true })).toBe(1);
  });
  it("membuka ulang berkas yang sama tidak menjalankan migrasi lagi dan data tetap ada", () => {
    const f = buatFolder();
    const lokasi = join(f, "data.db");
    const db1 = buka(lokasi);
    db1.prepare("INSERT INTO sesi (id, kode, judul, dibuat_pada) VALUES ('s1','ABC123','Kelas',1)").run();
    db1.close();
    const db2 = buka(lokasi);
    expect((db2.prepare("SELECT COUNT(*) AS n FROM sesi").get() as { n: number }).n).toBe(1);
  });
  it("menolak berkas DB yang versinya lebih baru dan tidak meninggalkan koneksi terbuka", () => {
    const f = buatFolder();
    const lokasi = join(f, "baru.db");
    const luar = new Database(lokasi);
    luar.pragma("user_version = 99");
    luar.close();
    expect(() => bukaBasisData(lokasi)).toThrow(/lebih baru/);
    // bila koneksi bocor, di Windows berkas ini akan terkunci dan tidak bisa dihapus
    rmSync(lokasi, { force: true });
    expect(existsSync(lokasi)).toBe(false);
  });
  it("menutup koneksi ketika lokasi tidak bisa dibuat", () => {
    const f = buatFolder();
    const berkas = join(f, "berkas.txt");
    writeFileSync(berkas, "x");
    // folder induk berupa berkas -> mkdir gagal
    expect(() => bukaBasisData(join(berkas, "data.db"))).toThrow();
  });
});

describe("hapusSesiKedaluwarsa", () => {
  const HARI = 86_400_000;
  const SEKARANG = 100 * HARI;

  function sesi(db: BasisData, id: string, status: "aktif" | "selesai", selesai: number | null) {
    db.prepare("INSERT INTO sesi (id, kode, judul, status, dibuat_pada, selesai_pada) VALUES (?,?,?,?,?,?)").run(
      id,
      id.toUpperCase().padEnd(6, "X"),
      "J",
      status,
      1,
      selesai,
    );
  }
  const ada = (db: BasisData, id: string) =>
    (db.prepare("SELECT COUNT(*) AS n FROM sesi WHERE id = ?").get(id) as { n: number }).n === 1;

  it("tidak menghapus apa pun pada DB kosong", () => {
    expect(hapusSesiKedaluwarsa(buka(":memory:"), SEKARANG, 30)).toBe(0);
  });
  it("menghapus sesi selesai yang lebih tua dari batas, menyimpan yang lebih baru", () => {
    const db = buka(":memory:");
    sesi(db, "lama", "selesai", SEKARANG - 31 * HARI);
    sesi(db, "baru", "selesai", SEKARANG - 29 * HARI);
    expect(hapusSesiKedaluwarsa(db, SEKARANG, 30)).toBe(1);
    expect(ada(db, "lama")).toBe(false);
    expect(ada(db, "baru")).toBe(true);
  });
  it("batas tepat: selesai persis di garis tidak dihapus, 1 ms lebih lama dihapus", () => {
    const db = buka(":memory:");
    sesi(db, "tepat", "selesai", SEKARANG - 30 * HARI);
    sesi(db, "lewat", "selesai", SEKARANG - 30 * HARI - 1);
    sesi(db, "belum", "selesai", SEKARANG - 30 * HARI + 1);
    expect(hapusSesiKedaluwarsa(db, SEKARANG, 30)).toBe(1);
    expect(ada(db, "tepat")).toBe(true);
    expect(ada(db, "lewat")).toBe(false);
    expect(ada(db, "belum")).toBe(true);
  });
  it("tidak pernah menghapus sesi aktif, seberapa tua pun", () => {
    const db = buka(":memory:");
    // Diubah karena migrasi 004 (review 3.3 Q2): hanya satu sesi aktif boleh ada.
    // Sesi aktif ini sengaja punya selesai_pada lama (aneh tapi mungkin): tetap tidak boleh dihapus.
    sesi(db, "aktifaneh", "aktif", 1);
    expect(hapusSesiKedaluwarsa(db, SEKARANG, 1)).toBe(0);
    expect(ada(db, "aktifaneh")).toBe(true);
  });
  it("hari = 0 menghapus semua sesi selesai yang berakhir sebelum sekarang", () => {
    const db = buka(":memory:");
    sesi(db, "a", "selesai", SEKARANG - 1);
    sesi(db, "b", "selesai", SEKARANG);
    expect(hapusSesiKedaluwarsa(db, SEKARANG, 0)).toBe(1);
    expect(ada(db, "b")).toBe(true);
  });
  it("ikut menghapus perangkat, jendela, peristiwa, tantangan, dan hasil (CASCADE)", () => {
    const db = buka(":memory:");
    sesi(db, "lama", "selesai", 1);
    sesi(db, "baru", "aktif", null);
    for (const sid of ["lama", "baru"]) {
      db.prepare(
        "INSERT INTO perangkat (id, sesi_id, nama_panggilan, jenis, platform, token_hash, bergabung_pada) VALUES (?,?,?,?,?,?,?)",
      ).run(`p-${sid}`, sid, "Budi", "hp", "android", "h", 1);
      db.prepare(
        `INSERT INTO jendela_aktivitas (sesi_id, perangkat_id, seq, ts_perangkat, diterima_pada, aktivitas, keyakinan,
          langkah, lompatan, mag_rata, mag_std, frek_dominan, puncak_g, min_g, bytes_mentah, bytes_terkirim)
         VALUES (?,?,1,1,1,'diam',1,0,0,1,0,0,1,1,0,0)`,
      ).run(sid, `p-${sid}`);
      db.prepare("INSERT INTO peristiwa (sesi_id, perangkat_id, waktu, jenis) VALUES (?,?,1,'gabung')").run(sid, `p-${sid}`);
      db.prepare("INSERT INTO tantangan (id, sesi_id, jenis, target, mulai_pada, berakhir_pada) VALUES (?,?,?,?,1,2)").run(
        `t-${sid}`,
        sid,
        "lompat_n",
        10,
      );
      db.prepare("INSERT INTO hasil_tantangan (tantangan_id, perangkat_id) VALUES (?,?)").run(`t-${sid}`, `p-${sid}`);
    }
    expect(hapusSesiKedaluwarsa(db, SEKARANG, 30)).toBe(1);
    for (const tabel of ["perangkat", "jendela_aktivitas", "peristiwa", "tantangan", "hasil_tantangan"]) {
      expect((db.prepare(`SELECT COUNT(*) AS n FROM ${tabel}`).get() as { n: number }).n).toBe(1);
    }
  });
});

// Review 3.2 T2: migrasi 002 pada database lama yang sudah berisi perangkat.
describe("migrasi 002_nama_kerangka.sql (review 3.2 T2)", () => {
  it("DB hasil migrasi 001 yang sudah berisi perangkat: baris lama mendapat 'lama:'+id dan versi menjadi 2", () => {
    const semua = bacaMigrasi();
    expect(semua.length).toBeGreaterThanOrEqual(2);
    expect(semua[1]!.nama).toBe("002_nama_kerangka.sql");

    const db = dbKosong();
    db.pragma("foreign_keys = ON");
    expect(jalankanMigrasi(db, [semua[0]!])).toEqual(["001_awal.sql"]);
    expect(db.pragma("user_version", { simple: true })).toBe(1);

    db.prepare("INSERT INTO sesi (id, kode, judul, dibuat_pada) VALUES ('s1','ABC123','Kelas',1)").run();
    const sisip = db.prepare(
      "INSERT INTO perangkat (id, sesi_id, nama_panggilan, jenis, platform, token_hash, bergabung_pada) VALUES (?,?,?,?,?,?,?)",
    );
    sisip.run("p1", "s1", "Budi", "hp", "android", "h", 1);
    sisip.run("p2", "s1", "Ani", "hp", "android", "h", 1);

    expect(jalankanMigrasi(db, semua.slice(0, 2))).toEqual(["002_nama_kerangka.sql"]);
    expect(db.pragma("user_version", { simple: true })).toBe(2);

    const baris = db.prepare("SELECT id, nama_panggilan, nama_kerangka FROM perangkat ORDER BY id").all();
    expect(baris).toEqual([
      { id: "p1", nama_panggilan: "Budi", nama_kerangka: "lama:p1" },
      { id: "p2", nama_panggilan: "Ani", nama_kerangka: "lama:p2" },
    ]);
  });

  it("setelah migrasi, indeks UNIQUE (sesi_id, nama_kerangka) aktif", () => {
    const db = buka(":memory:");
    db.prepare("INSERT INTO sesi (id, kode, judul, dibuat_pada) VALUES ('s1','ABC123','Kelas',1)").run();
    const sisip = db.prepare(
      "INSERT INTO perangkat (id, sesi_id, nama_panggilan, nama_kerangka, jenis, platform, token_hash, bergabung_pada) VALUES (?,?,?,?,?,?,?,?)",
    );
    sisip.run("p1", "s1", "Budi", "budi", "hp", "android", "h", 1);
    expect(() => sisip.run("p2", "s1", "Budı", "budi", "hp", "android", "h", 1)).toThrow(/UNIQUE/);
  });

  it("migrasi 002 dijalankan sekali saja pada DB yang sudah versi 2", () => {
    const f = buatFolder();
    const lokasi = join(f, "data.db");
    buka(lokasi).close();
    const db2 = buka(lokasi);
    expect(jalankanMigrasi(db2)).toEqual([]);
    expect(db2.pragma("user_version", { simple: true })).toBe(bacaMigrasi().length);
  });
});

// Review ulang 3.2 R2: migrasi 003 membangun ulang tabel perangkat tanpa merusak data anak.
describe("migrasi 003_nama_dicabut_bebas.sql (review ulang 3.2 R2)", () => {
  it("data anak tetap utuh, foreign key kembali aktif, dan versi menjadi 3", () => {
    const semua = bacaMigrasi();
    expect(semua[2]!.nama).toBe("003_nama_dicabut_bebas.sql");

    const db = dbKosong();
    db.pragma("foreign_keys = ON");
    jalankanMigrasi(db, semua.slice(0, 2));
    db.prepare("INSERT INTO sesi (id, kode, judul, dibuat_pada) VALUES ('s1','ABC123','Kelas',1)").run();
    db.prepare(
      "INSERT INTO perangkat (id, sesi_id, nama_panggilan, nama_kerangka, jenis, platform, token_hash, bergabung_pada, dicabut_pada) VALUES ('p1','s1','Budi','budi','hp','android','h',1,9)",
    ).run();
    db.prepare("INSERT INTO peristiwa (sesi_id, perangkat_id, waktu, jenis) VALUES ('s1','p1',2,'gabung')").run();

    expect(jalankanMigrasi(db, semua.slice(0, 3))).toEqual(["003_nama_dicabut_bebas.sql"]);
    expect(db.pragma("user_version", { simple: true })).toBe(3);
    expect(db.pragma("foreign_keys", { simple: true })).toBe(1);
    // DROP TABLE tidak memicu ON DELETE SET NULL / CASCADE
    expect(db.prepare("SELECT perangkat_id FROM peristiwa").get()).toEqual({ perangkat_id: "p1" });
    expect(db.prepare("SELECT nama_panggilan, dicabut_pada FROM perangkat").get()).toEqual({
      nama_panggilan: "Budi",
      dicabut_pada: 9,
    });
    // nama perangkat yang dicabut boleh dipakai lagi (UNIQUE nama mentah sudah dibuang)
    expect(() =>
      db.prepare(
        "INSERT INTO perangkat (id, sesi_id, nama_panggilan, nama_kerangka, jenis, platform, token_hash, bergabung_pada) VALUES ('p2','s1','Budi','budi','hp','android','h',3)",
      ).run(),
    ).not.toThrow();
    // foreign key benar-benar aktif lagi
    expect(() =>
      db.prepare("INSERT INTO peristiwa (sesi_id, perangkat_id, waktu, jenis) VALUES ('s1','tidakada',4,'gabung')").run(),
    ).toThrow(/FOREIGN KEY/);
  });

  it("migrasi yang merusak rujukan foreign key dibatalkan seluruhnya", () => {
    const db = dbKosong();
    db.pragma("foreign_keys = ON");
    jalankanMigrasi(db, bacaMigrasi().slice(0, 1));
    const rusak = {
      nomor: 2,
      nama: "002_rusak.sql",
      sql: "INSERT INTO peristiwa (sesi_id, waktu, jenis) VALUES ('tidakada', 1, 'gabung');",
    };
    expect(() => jalankanMigrasi(db, [bacaMigrasi()[0]!, rusak])).toThrow(/foreign key/);
    expect(db.pragma("user_version", { simple: true })).toBe(1);
    expect(db.prepare("SELECT COUNT(*) AS n FROM peristiwa").get()).toEqual({ n: 0 });
    expect(db.pragma("foreign_keys", { simple: true })).toBe(1);
  });
});

describe("jalankanMigrasi di dalam transaksi (review 3.2 R2-a)", () => {
  it("menolak berjalan, supaya DROP TABLE tidak memicu CASCADE", () => {
    const db = dbKosong();
    db.pragma("foreign_keys = ON");
    db.exec("BEGIN");
    expect(() => jalankanMigrasi(db, bacaMigrasi().slice(0, 1))).toThrow(/transaksi/);
    db.exec("ROLLBACK");
    expect(db.pragma("user_version", { simple: true })).toBe(0);
    expect(db.pragma("foreign_keys", { simple: true })).toBe(1);
  });
});

// Review 3.3 Q2: migrasi 004 membatasi paling banyak satu sesi aktif.
describe("migrasi 004_satu_sesi_aktif.sql (review 3.3 Q2)", () => {
  /** DB lama (migrasi 1-3) dengan 3 sesi aktif dan 1 sesi selesai. */
  function dbLama(): BasisData {
    const semua = bacaMigrasi();
    expect(semua[3]!.nama).toBe("004_satu_sesi_aktif.sql");
    const db = dbKosong();
    db.pragma("foreign_keys = ON");
    jalankanMigrasi(db, semua.slice(0, 3));
    expect(db.pragma("user_version", { simple: true })).toBe(3);
    const sisip = db.prepare(
      "INSERT INTO sesi (id, kode, judul, status, dibuat_pada, selesai_pada) VALUES (?,?,?,?,?,?)",
    );
    sisip.run("tertua", "AAAAAA", "Tertua", "aktif", 100, null);
    sisip.run("tengah", "BBBBBB", "Tengah", "aktif", 200, null);
    sisip.run("terbaru", "CCCCCC", "Terbaru", "aktif", 300, null);
    sisip.run("lama-selesai", "DDDDDD", "Sudah Selesai", "selesai", 50, 60);
    return db;
  }
  const baca = (db: BasisData, id: string) =>
    db.prepare("SELECT status, dibuat_pada, selesai_pada FROM sesi WHERE id = ?").get(id);

  it("DB lama berisi 3 sesi aktif: hanya yang terbaru tetap aktif, yang lain selesai dengan selesai_pada terisi", () => {
    const db = dbLama();
    expect(jalankanMigrasi(db, bacaMigrasi())).toEqual(["004_satu_sesi_aktif.sql"]);
    expect(db.pragma("user_version", { simple: true })).toBe(4);
    expect(baca(db, "terbaru")).toEqual({ status: "aktif", dibuat_pada: 300, selesai_pada: null });
    expect(baca(db, "tengah")).toEqual({ status: "selesai", dibuat_pada: 200, selesai_pada: 200 });
    expect(baca(db, "tertua")).toEqual({ status: "selesai", dibuat_pada: 100, selesai_pada: 100 });
    // sesi yang sudah selesai tidak berubah
    expect(baca(db, "lama-selesai")).toEqual({ status: "selesai", dibuat_pada: 50, selesai_pada: 60 });
  });

  it("waktu dibuat sama: yang dimasukkan terakhir yang tetap aktif", () => {
    const db = dbKosong();
    jalankanMigrasi(db, bacaMigrasi().slice(0, 3));
    const sisip = db.prepare("INSERT INTO sesi (id, kode, judul, dibuat_pada) VALUES (?,?,?,?)");
    sisip.run("a", "AAAAAA", "A", 100);
    sisip.run("b", "BBBBBB", "B", 100);
    jalankanMigrasi(db, bacaMigrasi());
    expect((baca(db, "a") as { status: string }).status).toBe("selesai");
    expect((baca(db, "b") as { status: string }).status).toBe("aktif");
  });

  it("sesi aktif yang sudah punya selesai_pada tidak ditimpa waktu selesainya", () => {
    const db = dbKosong();
    jalankanMigrasi(db, bacaMigrasi().slice(0, 3));
    const sisip = db.prepare("INSERT INTO sesi (id, kode, judul, status, dibuat_pada, selesai_pada) VALUES (?,?,?,?,?,?)");
    sisip.run("a", "AAAAAA", "A", "aktif", 100, 777);
    sisip.run("b", "BBBBBB", "B", "aktif", 200, null);
    jalankanMigrasi(db, bacaMigrasi());
    expect(baca(db, "a")).toEqual({ status: "selesai", dibuat_pada: 100, selesai_pada: 777 });
  });

  it("DB lama tanpa sesi aktif atau dengan satu sesi aktif tidak berubah", () => {
    const db = dbKosong();
    jalankanMigrasi(db, bacaMigrasi().slice(0, 3));
    db.prepare("INSERT INTO sesi (id, kode, judul, dibuat_pada) VALUES ('satu','AAAAAA','A',1)").run();
    jalankanMigrasi(db, bacaMigrasi());
    expect(baca(db, "satu")).toEqual({ status: "aktif", dibuat_pada: 1, selesai_pada: null });
  });

  it("DB kosong: migrasi berhasil dan user_version menjadi 4", () => {
    const db = buka(":memory:");
    expect(db.pragma("user_version", { simple: true })).toBe(4);
  });

  it("sesudah migrasi, menyisipkan sesi aktif kedua ditolak UNIQUE sesi.status", () => {
    const db = buka(":memory:");
    const sisip = db.prepare("INSERT INTO sesi (id, kode, judul, status, dibuat_pada) VALUES (?,?,?,?,?)");
    sisip.run("a", "AAAAAA", "A", "aktif", 1);
    expect(() => sisip.run("b", "BBBBBB", "B", "aktif", 2)).toThrow(/UNIQUE constraint failed: sesi\.status/);
  });

  it("sesi selesai boleh banyak, dan sesi aktif baru boleh dibuat setelah yang lama diakhiri", () => {
    const db = buka(":memory:");
    const sisip = db.prepare("INSERT INTO sesi (id, kode, judul, status, dibuat_pada, selesai_pada) VALUES (?,?,?,?,?,?)");
    expect(() => {
      sisip.run("s1", "AAAAAA", "A", "selesai", 1, 2);
      sisip.run("s2", "BBBBBB", "B", "selesai", 3, 4);
      sisip.run("s3", "CCCCCC", "C", "selesai", 5, 6);
    }).not.toThrow();
    sisip.run("a1", "DDDDDD", "D", "aktif", 7, null);
    db.prepare("UPDATE sesi SET status = 'selesai', selesai_pada = 8 WHERE id = 'a1'").run();
    expect(() => sisip.run("a2", "EEEEEE", "E", "aktif", 9, null)).not.toThrow();
  });

  it("mengaktifkan kembali sesi selesai saat sudah ada sesi aktif ditolak UNIQUE", () => {
    const db = buka(":memory:");
    const sisip = db.prepare("INSERT INTO sesi (id, kode, judul, status, dibuat_pada, selesai_pada) VALUES (?,?,?,?,?,?)");
    sisip.run("a", "AAAAAA", "A", "aktif", 1, null);
    sisip.run("b", "BBBBBB", "B", "selesai", 2, 3);
    expect(() => db.prepare("UPDATE sesi SET status = 'aktif' WHERE id = 'b'").run()).toThrow(/UNIQUE/);
  });

  it("migrasi 004 tidak mengusik data anak (perangkat, peristiwa) milik sesi yang ditutup", () => {
    const db = dbLama();
    db.prepare(
      "INSERT INTO perangkat (id, sesi_id, nama_panggilan, nama_kerangka, jenis, platform, token_hash, bergabung_pada) VALUES ('p1','tertua','Budi','budi','hp','android','h',1)",
    ).run();
    jalankanMigrasi(db, bacaMigrasi());
    expect(db.prepare("SELECT COUNT(*) AS n FROM perangkat").get()).toEqual({ n: 1 });
  });
});
