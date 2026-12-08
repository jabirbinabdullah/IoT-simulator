/**
 * Repositori: semua query ke SQLite ada di sini, sebagai prepared statement yang disiapkan
 * sekali saat server menyala. Tidak ada SQL yang disusun dari string masukan.
 *
 * Nama kolom sama dengan docs/skema-database.md (bahasa Indonesia, snake_case), supaya mudah
 * dicocokkan saat mahasiswa membuka database dengan DB Browser for SQLite.
 *
 * Query untuk tantangan (tugas 3.8), riwayat (3.9c), dan ekspor (3.9d) ditambahkan di tugasnya masing-masing.
 */
import type { Aktivitas } from "@iot/shared";
import { kerangkaNama } from "../keamanan/nama.js";
import type { BasisData } from "./basisdata.js";

// ---------------------------------------------------------------------------
// Tipe baris
// ---------------------------------------------------------------------------

export type StatusSesi = "aktif" | "selesai";
export type JenisPerangkat = "hp" | "virtual";
export type PlatformPerangkat = "android" | "ios" | "lainnya" | "sim";
export type StatusPerangkat = "online" | "offline" | "latar";

export const JENIS_PERISTIWA = [
  "gabung",
  "online",
  "offline",
  "latar",
  "dikeluarkan",
  "tolak_acl",
  "tolak_skema",
  "tolak_rate",
  "tolak_auth",
  "tantangan_mulai",
  "tantangan_selesai",
  "perintah",
  "sesi_berakhir",
] as const;
export type JenisPeristiwa = (typeof JENIS_PERISTIWA)[number];

export interface BarisSesi {
  id: string;
  kode: string;
  judul: string;
  status: StatusSesi;
  dibuat_pada: number;
  selesai_pada: number | null;
}

export interface BarisPerangkat {
  id: string;
  sesi_id: string;
  nama_panggilan: string;
  /** kerangka nama (keamanan/nama.ts), unik per sesi di antara perangkat aktif (migrasi 003); diisi otomatis oleh repositori (migrasi 002) */
  nama_kerangka: string;
  jenis: JenisPerangkat;
  platform: PlatformPerangkat;
  token_hash: string;
  bergabung_pada: number;
  terakhir_terlihat: number | null;
  status: StatusPerangkat;
  dicabut_pada: number | null;
}

export type PerangkatBaru = Pick<
  BarisPerangkat,
  "id" | "sesi_id" | "nama_panggilan" | "jenis" | "platform" | "token_hash" | "bergabung_pada"
>;

export interface BarisJendela {
  sesi_id: string;
  perangkat_id: string;
  seq: number;
  ts_perangkat: number;
  diterima_pada: number;
  aktivitas: Aktivitas;
  keyakinan: number;
  langkah: number;
  lompatan: number;
  mag_rata: number;
  mag_std: number;
  frek_dominan: number;
  puncak_g: number;
  min_g: number;
  baterai: number | null;
  bytes_mentah: number;
  bytes_terkirim: number;
  latensi_ms: number | null;
}

export interface PeristiwaBaru {
  sesi_id: string;
  perangkat_id: string | null;
  waktu: number;
  jenis: JenisPeristiwa;
  /**
   * Detail kecil tanpa data pribadi dan tanpa nilai masukan (B2): hanya kode galat,
   * path field, atau angka. Disimpan sebagai JSON.
   */
  detail?: Record<string, string | number | boolean | null> | null;
}

/** Baris tabel tantangan (tugas 3.8b). */
export interface BarisTantangan {
  id: string;
  sesi_id: string;
  jenis: "lompat_n" | "langkah_n" | "semua_diam";
  target: number;
  mulai_pada: number;
  berakhir_pada: number;
  status: "berjalan" | "selesai" | "batal";
  berhasil: 0 | 1 | null;
}

/** Hasil satu perangkat dalam satu tantangan (tabel hasil_tantangan). */
export interface HasilTantanganBaru {
  perangkat_id: string;
  progres: number;
  selesai_pada: number | null;
  peringkat: number | null;
}

/** Rentang riwayat (3.9c): waktu server ms, lebar kotak ms, jumlah kotak ≥ 1. */
export interface RentangRiwayat {
  mulai: number;
  akhir: number;
  lebarMs: number;
  jumlahKotak: number;
}

/**
 * Satu kotak riwayat yang berisi data (kotak kosong tidak dikembalikan). Hanya HP asli yang
 * belum dikeluarkan. `kotak` = indeks 0 … jumlahKotak-1.
 */
export interface BarisKotakRiwayat {
  kotak: number;
  diam: number;
  jalan: number;
  lari: number;
  lompat: number;
  tidak_diketahui: number;
  perangkat: number;
  langkah: number;
  lompatan: number;
  pesan: number;
  bytes_mentah: number;
  bytes_terkirim: number;
  /** rata-rata latensi yang ada (belum dibulatkan); null bila tidak ada */
  latensi_rata: number | null;
}

/**
 * Satu baris ekspor CSV (3.9d, P6–P8): hanya kolom yang boleh keluar, ditambah `id` dan
 * `diterima_pada` untuk melanjutkan potongan. Tanpa baterai dan ts_perangkat.
 */
export interface BarisEkspor {
  id: number;
  perangkat_id: string;
  diterima_pada: number;
  seq: number;
  aktivitas: Aktivitas;
  keyakinan: number;
  langkah: number;
  lompatan: number;
  mag_rata: number;
  mag_std: number;
  frek_dominan: number;
  puncak_g: number;
  min_g: number;
  bytes_mentah: number;
  bytes_terkirim: number;
  latensi_ms: number | null;
}

/** Posisi lanjut potongan ekspor: baris terakhir yang sudah dikirim (urut waktu server, lalu id). */
export interface PosisiEkspor {
  t: number;
  id: number;
}

export interface BarisPeristiwa {
  id: number;
  sesi_id: string;
  perangkat_id: string | null;
  waktu: number;
  jenis: JenisPeristiwa;
  detail: string | null;
}

// ---------------------------------------------------------------------------
// Perangkat virtual (tugas 3.9a)
// ---------------------------------------------------------------------------

/** Nama perangkat virtual ke-`nomor` di satu sesi: "sim-0001", "sim-0002", … */
export function namaVirtual(nomor: number): string {
  return `sim-${String(nomor).padStart(4, "0")}`;
}

/**
 * Kerangka nama perangkat virtual. Nama HP hanya boleh berisi huruf, angka, spasi, dan - _ .
 * (POLA_NAMA di shared), jadi kerangkanya tidak pernah memuat ":" dan "virtual:<id>" tidak pernah
 * bentrok dengan nama HP di indeks unik kerangka.
 */
export function kerangkaVirtual(id: string): string {
  return `virtual:${id}`;
}

// ---------------------------------------------------------------------------
// Repositori
// ---------------------------------------------------------------------------

export function buatRepositori(db: BasisData) {
  const s = {
    // sesi
    buatSesi: db.prepare<[string, string, string, number]>(
      "INSERT INTO sesi (id, kode, judul, dibuat_pada) VALUES (?, ?, ?, ?)",
    ),
    ambilSesi: db.prepare<[string], BarisSesi>("SELECT * FROM sesi WHERE id = ?"),
    ambilSesiAktifMenurutKode: db.prepare<[string], BarisSesi>(
      "SELECT * FROM sesi WHERE kode = ? AND status = 'aktif'",
    ),
    sesiAktifTerbaru: db.prepare<[], BarisSesi>(
      "SELECT * FROM sesi WHERE status = 'aktif' ORDER BY dibuat_pada DESC, rowid DESC LIMIT 1",
    ),
    daftarSesi: db.prepare<[], BarisSesi>(
      "SELECT * FROM sesi ORDER BY dibuat_pada DESC, rowid DESC",
    ),
    kodeDipakai: db.prepare<[string], { ada: number }>(
      "SELECT 1 AS ada FROM sesi WHERE kode = ?",
    ),
    akhiriSesi: db.prepare<[number, string]>(
      "UPDATE sesi SET status = 'selesai', selesai_pada = ? WHERE id = ? AND status = 'aktif'",
    ),
    hapusSesi: db.prepare<[string]>("DELETE FROM sesi WHERE id = ?"),
    gantiKode: db.prepare<[string, string]>(
      "UPDATE sesi SET kode = ? WHERE id = ? AND status = 'aktif'",
    ),

    // perangkat
    tambahPerangkat: db.prepare<[PerangkatBaru & { nama_kerangka: string }]>(
      `INSERT INTO perangkat (id, sesi_id, nama_panggilan, nama_kerangka, jenis, platform, token_hash, bergabung_pada)
       VALUES (@id, @sesi_id, @nama_panggilan, @nama_kerangka, @jenis, @platform, @token_hash, @bergabung_pada)`,
    ),
    ambilPerangkat: db.prepare<[string], BarisPerangkat>("SELECT * FROM perangkat WHERE id = ?"),
    daftarPerangkatSesi: db.prepare<[string], BarisPerangkat>(
      "SELECT * FROM perangkat WHERE sesi_id = ? ORDER BY bergabung_pada, rowid",
    ),
    hitungPerangkat: db.prepare<[string, JenisPerangkat], { jumlah: number }>(
      "SELECT COUNT(*) AS jumlah FROM perangkat WHERE sesi_id = ? AND jenis = ?",
    ),
    hitungPerangkatAktif: db.prepare<[string, JenisPerangkat], { jumlah: number }>(
      "SELECT COUNT(*) AS jumlah FROM perangkat WHERE sesi_id = ? AND jenis = ? AND dicabut_pada IS NULL",
    ),
    namaDiSesi: db.prepare<[string], { nama_panggilan: string }>(
      "SELECT nama_panggilan FROM perangkat WHERE sesi_id = ?",
    ),
    kerangkaDipakai: db.prepare<[string, string], { ada: number }>(
      "SELECT 1 AS ada FROM perangkat WHERE sesi_id = ? AND nama_kerangka = ? AND dicabut_pada IS NULL",
    ),
    kerangkaDipakaiSelain: db.prepare<[string, string, string], { ada: number }>(
      "SELECT 1 AS ada FROM perangkat WHERE sesi_id = ? AND nama_kerangka = ? AND id <> ? AND dicabut_pada IS NULL",
    ),
    perbaruiStatusPerangkat: db.prepare<[StatusPerangkat, number, string]>(
      // Perangkat yang sudah dicabut tidak boleh tampak "online" lagi (MUST-DO review 3.2).
      "UPDATE perangkat SET status = ?, terakhir_terlihat = ? WHERE id = ? AND dicabut_pada IS NULL",
    ),
    offlinkanSesi: db.prepare<[number, string]>(
      "UPDATE perangkat SET status = 'offline', terakhir_terlihat = COALESCE(terakhir_terlihat, ?) WHERE sesi_id = ? AND status <> 'offline'",
    ),
    offlinkanSemua: db.prepare<[]>("UPDATE perangkat SET status = 'offline' WHERE status <> 'offline'"),
    perbaruiTerakhirTerlihat: db.prepare<[number, string]>(
      "UPDATE perangkat SET terakhir_terlihat = ? WHERE id = ? AND dicabut_pada IS NULL",
    ),
    cabutPerangkat: db.prepare<[number, string]>(
      "UPDATE perangkat SET dicabut_pada = ?, status = 'offline' WHERE id = ? AND dicabut_pada IS NULL",
    ),
    cabutPerangkatSesi: db.prepare<[number, string, string]>(
      "UPDATE perangkat SET dicabut_pada = ?, status = 'offline' WHERE id = ? AND sesi_id = ? AND dicabut_pada IS NULL",
    ),
    gantiNama: db.prepare<[string, string, string]>(
      "UPDATE perangkat SET nama_panggilan = ?, nama_kerangka = ? WHERE id = ? AND dicabut_pada IS NULL",
    ),
    // perangkat virtual (tugas 3.9a)
    idVirtualAktif: db.prepare<[string], { id: string }>(
      "SELECT id FROM perangkat WHERE sesi_id = ? AND jenis = 'virtual' AND dicabut_pada IS NULL ORDER BY rowid",
    ),
    cabutVirtualSesi: db.prepare<[number, string]>(
      "UPDATE perangkat SET dicabut_pada = ?, status = 'offline' WHERE sesi_id = ? AND jenis = 'virtual' AND dicabut_pada IS NULL",
    ),

    // jendela_aktivitas
    sisipkanJendela: db.prepare<[BarisJendela]>(
      `INSERT INTO jendela_aktivitas (
         sesi_id, perangkat_id, seq, ts_perangkat, diterima_pada, aktivitas, keyakinan,
         langkah, lompatan, mag_rata, mag_std, frek_dominan, puncak_g, min_g, baterai,
         bytes_mentah, bytes_terkirim, latensi_ms)
       VALUES (
         @sesi_id, @perangkat_id, @seq, @ts_perangkat, @diterima_pada, @aktivitas, @keyakinan,
         @langkah, @lompatan, @mag_rata, @mag_std, @frek_dominan, @puncak_g, @min_g, @baterai,
         @bytes_mentah, @bytes_terkirim, @latensi_ms)`,
    ),

    // peristiwa
    catatPeristiwa: db.prepare<
      [{ sesi_id: string; perangkat_id: string | null; waktu: number; jenis: string; detail: string | null }]
    >(
      `INSERT INTO peristiwa (sesi_id, perangkat_id, waktu, jenis, detail)
       VALUES (@sesi_id, @perangkat_id, @waktu, @jenis, @detail)`,
    ),
    peristiwaTerbaru: db.prepare<[string, number], BarisPeristiwa>(
      "SELECT * FROM peristiwa WHERE sesi_id = ? ORDER BY waktu DESC, id DESC LIMIT ?",
    ),

    // statistik (tugas 3.7b)
    daftarSesiAktif: db.prepare<[], BarisSesi>("SELECT * FROM sesi WHERE status = 'aktif'"),
    hitungOnline: db.prepare<[string, JenisPerangkat], { jumlah: number }>(
      "SELECT COUNT(*) AS jumlah FROM perangkat WHERE sesi_id = ? AND jenis = ? AND status = 'online' AND dicabut_pada IS NULL",
    ),
    namaPerangkatSesi: db.prepare<[string], { id: string; nama_panggilan: string; jenis: JenisPerangkat }>(
      "SELECT id, nama_panggilan, jenis FROM perangkat WHERE sesi_id = ? AND dicabut_pada IS NULL",
    ),
    totalPerPerangkat: db.prepare<[string], { perangkat_id: string; langkah: number; lompatan: number }>(
      `SELECT j.perangkat_id, SUM(j.langkah) AS langkah, SUM(j.lompatan) AS lompatan
       FROM jendela_aktivitas j JOIN perangkat p ON p.id = j.perangkat_id
       WHERE j.sesi_id = ? AND p.dicabut_pada IS NULL
       GROUP BY j.perangkat_id`,
    ),

    // riwayat (tugas 3.9c, P5). Memakai idx_jendela_sesi_waktu (sesi_id, diterima_pada).
    // Jendela tepat di `akhir` masuk kotak terakhir (MIN). CAST: pembagian bulat walau parameter
    // terikat sebagai REAL.
    riwayatJendela: db.prepare<[{ sesi: string; dari: number } & RentangRiwayat], BarisKotakRiwayat>(
      `SELECT MIN(CAST((j.diterima_pada - @mulai) / @lebarMs AS INTEGER), @jumlahKotak - 1) AS kotak,
         SUM(j.aktivitas = 'diam') AS diam,
         SUM(j.aktivitas = 'jalan') AS jalan,
         SUM(j.aktivitas = 'lari') AS lari,
         SUM(j.aktivitas = 'lompat') AS lompat,
         SUM(j.aktivitas = 'tidak_diketahui') AS tidak_diketahui,
         COUNT(DISTINCT j.perangkat_id) AS perangkat,
         SUM(j.langkah) AS langkah,
         SUM(j.lompatan) AS lompatan,
         COUNT(*) AS pesan,
         SUM(j.bytes_mentah) AS bytes_mentah,
         SUM(j.bytes_terkirim) AS bytes_terkirim,
         AVG(j.latensi_ms) AS latensi_rata
       FROM jendela_aktivitas j JOIN perangkat p ON p.id = j.perangkat_id
       WHERE j.sesi_id = @sesi AND j.diterima_pada BETWEEN @dari AND @akhir
         AND p.jenis = 'hp' AND p.dicabut_pada IS NULL
       GROUP BY kotak
       ORDER BY kotak`,
    ),
    // ekspor CSV (tugas 3.9d). Perangkat belum dicabut yang punya ≥ 1 jendela sampai batas id
    // (memakai idx_jendela_perangkat_waktu lewat EXISTS).
    perangkatEkspor: db.prepare<[{ sesi: string; maks: number }], { id: string; jenis: JenisPerangkat }>(
      `SELECT p.id, p.jenis FROM perangkat p
       WHERE p.sesi_id = @sesi AND p.dicabut_pada IS NULL
         AND EXISTS (SELECT 1 FROM jendela_aktivitas j
                     WHERE j.perangkat_id = p.id AND j.sesi_id = @sesi AND j.id <= @maks)
       ORDER BY p.rowid`,
    ),
    idJendelaTerakhir: db.prepare<[], { maks: number | null }>("SELECT MAX(id) AS maks FROM jendela_aktivitas"),
    // Satu potongan, urut (diterima_pada, id), lanjut sesudah posisi terakhir. Memakai
    // idx_jendela_sesi_waktu (sesi_id, diterima_pada, rowid), jadi tanpa pengurutan tambahan.
    potonganEkspor: db.prepare<[{ sesi: string; maks: number; t: number; id: number; batas: number }], BarisEkspor>(
      `SELECT j.id, j.perangkat_id, j.diterima_pada, j.seq, j.aktivitas, j.keyakinan, j.langkah,
         j.lompatan, j.mag_rata, j.mag_std, j.frek_dominan, j.puncak_g, j.min_g, j.bytes_mentah,
         j.bytes_terkirim, j.latensi_ms
       FROM jendela_aktivitas j
       WHERE j.sesi_id = @sesi AND j.diterima_pada >= @t
         AND (j.diterima_pada > @t OR j.id > @id) AND j.id <= @maks
       ORDER BY j.diterima_pada, j.id
       LIMIT @batas`,
    ),
    tantanganSesi: db.prepare<[string], BarisTantangan>(
      "SELECT * FROM tantangan WHERE sesi_id = ? ORDER BY mulai_pada, rowid",
    ),

    // tantangan (tugas 3.8b)
    buatTantangan: db.prepare<[Omit<BarisTantangan, "status" | "berhasil">]>(
      `INSERT INTO tantangan (id, sesi_id, jenis, target, mulai_pada, berakhir_pada)
       VALUES (@id, @sesi_id, @jenis, @target, @mulai_pada, @berakhir_pada)`,
    ),
    ambilTantangan: db.prepare<[string], BarisTantangan>("SELECT * FROM tantangan WHERE id = ?"),
    akhiriTantangan: db.prepare<["selesai" | "batal", 0 | 1 | null, number, string]>(
      "UPDATE tantangan SET status = ?, berhasil = ?, berakhir_pada = ? WHERE id = ? AND status = 'berjalan'",
    ),
    batalkanTantanganBerjalan: db.prepare<[number]>(
      "UPDATE tantangan SET status = 'batal', berakhir_pada = MIN(berakhir_pada, ?) WHERE status = 'berjalan'",
    ),
    simpanHasilTantangan: db.prepare<[HasilTantanganBaru & { tantangan_id: string }]>(
      // Hanya perangkat yang belum dicabut (S2, review 3.8a) DAN milik sesi tantangan itu
      // (R-5, review 3.8b): pertahanan lapis kedua bila pemanggil keliru memberi ID.
      `INSERT INTO hasil_tantangan (tantangan_id, perangkat_id, progres, selesai_pada, peringkat)
       SELECT @tantangan_id, @perangkat_id, @progres, @selesai_pada, @peringkat
       WHERE EXISTS (
         SELECT 1 FROM perangkat p JOIN tantangan t ON t.sesi_id = p.sesi_id
         WHERE p.id = @perangkat_id AND t.id = @tantangan_id AND p.dicabut_pada IS NULL)
       ON CONFLICT (tantangan_id, perangkat_id) DO UPDATE SET
         progres = excluded.progres, selesai_pada = excluded.selesai_pada, peringkat = excluded.peringkat`,
    ),
    hapusHasilDicabut: db.prepare<[string]>(
      // R-1 (review 3.8b): HP yang selesai lalu dikeluarkan sebelum tantangan berakhir.
      `DELETE FROM hasil_tantangan
       WHERE tantangan_id = ?
         AND perangkat_id IN (SELECT id FROM perangkat WHERE dicabut_pada IS NOT NULL)`,
    ),
    hasilTantangan: db.prepare<[string], HasilTantanganBaru>(
      "SELECT perangkat_id, progres, selesai_pada, peringkat FROM hasil_tantangan WHERE tantangan_id = ? ORDER BY perangkat_id",
    ),
  };

  const catat = (p: PeristiwaBaru) =>
    s.catatPeristiwa.run({
      sesi_id: p.sesi_id,
      perangkat_id: p.perangkat_id,
      waktu: p.waktu,
      jenis: p.jenis,
      detail: p.detail == null ? null : JSON.stringify(p.detail),
    });

  /**
   * Perangkat baru + peristiwanya dalam SATU transaksi (review 3.4, temuan 2): bila mencatat
   * peristiwa gagal, perangkat juga batal dibuat, jadi tidak ada perangkat "hantu" yang
   * memakai nama dan kuota tanpa pernah menerima token.
   */
  const tambahPerangkatDenganPeristiwa = db.transaction(
    (p: PerangkatBaru, peristiwa: Omit<PeristiwaBaru, "sesi_id" | "perangkat_id" | "waktu">) => {
      s.tambahPerangkat.run({ ...p, nama_kerangka: kerangkaNama(p.nama_panggilan) });
      catat({ ...peristiwa, sesi_id: p.sesi_id, perangkat_id: p.id, waktu: p.bergabung_pada });
    },
  );

  /** Banyak jendela dalam SATU transaksi (penulisan batch tiap 1 dtk, ADR-005). */
  const sisipkanBanyakJendela = db.transaction((daftar: readonly BarisJendela[]) => {
    for (const j of daftar) s.sisipkanJendela.run(j);
    return daftar.length;
  });

  /**
   * Batch ingest (tugas 3.6): jendela baru + terakhir_terlihat perangkat dalam SATU transaksi.
   * Galat (mis. FK karena sesi baru dihapus) membatalkan seluruh batch.
   */
  const simpanBatch = db.transaction(
    (jendela: readonly BarisJendela[], terlihat: ReadonlyMap<string, number>) => {
      for (const j of jendela) s.sisipkanJendela.run(j);
      for (const [id, waktu] of terlihat) s.perbaruiTerakhirTerlihat.run(waktu, id);
      return jendela.length;
    },
  );

  /**
   * Keluarkan (tunggal dan massal, K11): cabut token + peristiwa "dikeluarkan" untuk tiap HP
   * dalam SATU transaksi. Hanya perangkat milik `sesiId` yang belum dicabut yang berubah
   * (lapis kedua di SQL). Hasil: ID yang benar-benar dicabut sekarang, urutan sesuai masukan.
   */
  const keluarkanPerangkat = db.transaction((sesiId: string, ids: readonly string[], waktu: number): string[] => {
    const dicabut: string[] = [];
    for (const id of ids) {
      if (s.cabutPerangkatSesi.run(waktu, id, sesiId).changes !== 1) continue;
      catat({ sesi_id: sesiId, perangkat_id: id, waktu, jenis: "dikeluarkan" });
      dicabut.push(id);
    }
    return dicabut;
  });

  /**
   * Perangkat virtual (tugas 3.9a): semua baris + SATU peristiwa "gabung" (perangkat_id null,
   * detail {jenis, jumlah}) dalam satu transaksi, supaya log proyektor tidak dibanjiri 1000 baris.
   * Nama "sim-0001" dst. melanjutkan nomor baris virtual sesi ini. Kerangka "virtual:<id>" tidak
   * mungkin sama dengan kerangka nama HP (lihat kerangkaVirtual).
   */
  const tambahVirtual = db.transaction(
    (sesiId: string, ids: readonly string[], tokenHash: string, waktu: number): void => {
      const nomorAwal = (s.hitungPerangkat.get(sesiId, "virtual")?.jumlah ?? 0) + 1;
      ids.forEach((id, i) => {
        s.tambahPerangkat.run({
          id,
          sesi_id: sesiId,
          nama_panggilan: namaVirtual(nomorAwal + i),
          nama_kerangka: kerangkaVirtual(id),
          jenis: "virtual",
          platform: "sim",
          token_hash: tokenHash,
          bergabung_pada: waktu,
        });
      });
      catat({ sesi_id: sesiId, perangkat_id: null, waktu, jenis: "gabung", detail: { jenis: "virtual", jumlah: ids.length } });
    },
  );

  /**
   * Hapus (cabut) semua perangkat virtual aktif sesi ini + SATU peristiwa "dikeluarkan"
   * (perangkat_id null, detail {jenis, jumlah}) bila ada yang dicabut. Hasil: ID yang dicabut.
   */
  const hapusVirtual = db.transaction((sesiId: string, waktu: number): string[] => {
    const ids = s.idVirtualAktif.all(sesiId).map((r) => r.id);
    if (ids.length === 0) return ids;
    s.cabutVirtualSesi.run(waktu, sesiId);
    catat({ sesi_id: sesiId, perangkat_id: null, waktu, jenis: "dikeluarkan", detail: { jenis: "virtual", jumlah: ids.length } });
    return ids;
  });

  /** Tantangan baru + peristiwa tantangan_mulai dalam satu transaksi. */
  const buatTantangan = db.transaction((t: Omit<BarisTantangan, "status" | "berhasil">) => {
    s.buatTantangan.run(t);
    catat({
      sesi_id: t.sesi_id,
      perangkat_id: null,
      waktu: t.mulai_pada,
      jenis: "tantangan_mulai",
      detail: { id: t.id, jenis: t.jenis, target: t.target },
    });
  });

  /**
   * Tantangan berakhir (K6): status + hasil semua perangkat + peristiwa dalam satu transaksi.
   * Tidak melakukan apa-apa bila tantangan sudah tidak berjalan.
   * R-1 (review 3.8b): baris hasil perangkat yang sudah dicabut (mis. selesai lalu dikeluarkan)
   * dihapus. Peringkat sisanya TIDAK diurut ulang: peringkat = urutan selesai saat itu, sama
   * dengan yang sudah dikirim ke HP, jadi bisa ada celah (mis. 1, 3).
   */
  const akhiriTantangan = db.transaction(
    (
      id: string,
      akhir: { status: "selesai" | "batal"; berhasil: boolean | null; waktu: number },
      hasil: readonly HasilTantanganBaru[],
    ): boolean => {
      const berhasil = akhir.berhasil === null ? null : akhir.berhasil ? 1 : 0;
      if (s.akhiriTantangan.run(akhir.status, berhasil, akhir.waktu, id).changes !== 1) return false;
      for (const h of hasil) s.simpanHasilTantangan.run({ ...h, tantangan_id: id });
      s.hapusHasilDicabut.run(id);
      const sesiId = s.ambilTantangan.get(id)!.sesi_id;
      catat({
        sesi_id: sesiId,
        perangkat_id: null,
        waktu: akhir.waktu,
        jenis: "tantangan_selesai",
        detail: { id, status: akhir.status, berhasil: akhir.berhasil },
      });
      return true;
    },
  );

  return {
    /** Jalankan beberapa penulisan dalam satu transaksi; galat membatalkan semuanya. */
    dalamTransaksi: (kerja: () => void): void => db.transaction(kerja)(),
    // --- tantangan (tugas 3.8b) ---
    buatTantangan(t: Omit<BarisTantangan, "status" | "berhasil">): void {
      buatTantangan(t);
    },
    ambilTantangan: (id: string): BarisTantangan | undefined => s.ambilTantangan.get(id),
    /** true bila tantangan tadinya berjalan dan sekarang tercatat berakhir. */
    akhiriTantangan: (
      id: string,
      akhir: { status: "selesai" | "batal"; berhasil: boolean | null; waktu: number },
      hasil: readonly HasilTantanganBaru[],
    ): boolean => akhiriTantangan(id, akhir, hasil),
    /** K6: saat server menyala, tantangan yang masih "berjalan" (sisa proses lama) menjadi batal. */
    batalkanTantanganBerjalan: (waktu: number): number => s.batalkanTantanganBerjalan.run(waktu).changes,
    /** Hasil satu HP saat ia selesai (K6). Perangkat yang sudah dicabut dilewati (S2). */
    simpanHasilTantangan: (tantanganId: string, h: HasilTantanganBaru): void => {
      s.simpanHasilTantangan.run({ ...h, tantangan_id: tantanganId });
    },
    hasilTantangan: (tantanganId: string): HasilTantanganBaru[] => s.hasilTantangan.all(tantanganId),

    // --- sesi ---
    buatSesi(sesi: Pick<BarisSesi, "id" | "kode" | "judul" | "dibuat_pada">): void {
      s.buatSesi.run(sesi.id, sesi.kode, sesi.judul, sesi.dibuat_pada);
    },
    ambilSesi: (id: string): BarisSesi | undefined => s.ambilSesi.get(id),
    /** Hanya sesi berstatus aktif; kode sesi yang sudah selesai tidak bisa dipakai bergabung. */
    ambilSesiAktifMenurutKode: (kode: string): BarisSesi | undefined =>
      s.ambilSesiAktifMenurutKode.get(kode),
    sesiAktifTerbaru: (): BarisSesi | undefined => s.sesiAktifTerbaru.get(),
    daftarSesi: (): BarisSesi[] => s.daftarSesi.all(),
    /** Kode join unik di seluruh tabel (juga sesi yang sudah selesai), sesuai UNIQUE di DDL. */
    kodeDipakai: (kode: string): boolean => s.kodeDipakai.get(kode) !== undefined,
    /** true bila sesi tadinya aktif dan sekarang selesai. */
    akhiriSesi: (id: string, waktu: number): boolean => s.akhiriSesi.run(waktu, id).changes === 1,
    /** Hapus sesi beserta seluruh datanya (CASCADE). true bila ada yang dihapus. */
    hapusSesi: (id: string): boolean => s.hapusSesi.run(id).changes === 1,
    /** Ganti kode join sesi aktif (dosen). Kode bentrok → SqliteError UNIQUE. */
    gantiKode: (id: string, kode: string): boolean => s.gantiKode.run(kode, id).changes === 1,

    // --- perangkat ---
    /**
     * Menambah perangkat. Kerangka nama dihitung di sini. Nama yang kerangkanya sudah dipakai
     * perangkat AKTIF (belum dicabut) di sesi yang sama ditolak DB (SqliteError SQLITE_CONSTRAINT_UNIQUE).
     */
    tambahPerangkat(p: PerangkatBaru): void {
      s.tambahPerangkat.run({ ...p, nama_kerangka: kerangkaNama(p.nama_panggilan) });
    },
    /**
     * Seperti tambahPerangkat, ditambah satu peristiwa (mis. "gabung") dalam transaksi yang sama.
     * Waktu peristiwa = bergabung_pada. Galat (mis. UNIQUE kerangka) membatalkan keduanya.
     */
    tambahPerangkatDenganPeristiwa(
      p: PerangkatBaru,
      peristiwa: Omit<PeristiwaBaru, "sesi_id" | "perangkat_id" | "waktu">,
    ): void {
      tambahPerangkatDenganPeristiwa(p, peristiwa);
    },
    ambilPerangkat: (id: string): BarisPerangkat | undefined => s.ambilPerangkat.get(id),
    daftarPerangkatSesi: (sesiId: string): BarisPerangkat[] => s.daftarPerangkatSesi.all(sesiId),
    /** Termasuk perangkat yang sudah dikeluarkan, supaya batas per sesi tak bisa diakali. */
    hitungPerangkat: (sesiId: string, jenis: JenisPerangkat): number =>
      s.hitungPerangkat.get(sesiId, jenis)?.jumlah ?? 0,
    /** Hanya perangkat yang belum dikeluarkan (kuota 100 HP aktif per sesi, tugas 3.4). */
    hitungPerangkatAktif: (sesiId: string, jenis: JenisPerangkat): number =>
      s.hitungPerangkatAktif.get(sesiId, jenis)?.jumlah ?? 0,
    /** Apakah kerangka nama ini sudah dipakai perangkat aktif di sesi ini? */
    kerangkaDipakai: (sesiId: string, kerangka: string): boolean =>
      s.kerangkaDipakai.get(sesiId, kerangka) !== undefined,
    /**
     * Seperti kerangkaDipakai, tetapi perangkat `kecualiId` sendiri tidak dihitung: ganti nama ke
     * nama yang tampak sama dengan namanya sendiri (mis. "Rina" → "rina") boleh (3.8d, keputusan lead 7).
     */
    kerangkaDipakaiSelain: (sesiId: string, kerangka: string, kecualiId: string): boolean =>
      s.kerangkaDipakaiSelain.get(sesiId, kerangka, kecualiId) !== undefined,
    namaDiSesi: (sesiId: string): string[] => s.namaDiSesi.all(sesiId).map((r) => r.nama_panggilan),
    /** Apakah perangkat aktif di sesi ini sudah memakai nama yang tampak sama (kerangka sama)? Untuk pesan galat ramah. */
    namaMiripDipakai: (sesiId: string, nama: string): boolean =>
      s.kerangkaDipakai.get(sesiId, kerangkaNama(nama)) !== undefined,
    perbaruiStatusPerangkat: (id: string, status: StatusPerangkat, waktu: number): boolean =>
      s.perbaruiStatusPerangkat.run(status, waktu, id).changes === 1,
    /**
     * Semua perangkat sesi ini menjadi offline (sesi berakhir; review 3.6, T6). Juga perangkat
     * yang tidak dikenal di memori, mis. setelah server restart. Hasil: jumlah baris diubah.
     */
    offlinkanSesi: (sesiId: string, waktu: number): number => s.offlinkanSesi.run(waktu, sesiId).changes,
    /** Saat server menyala belum ada koneksi MQTT, jadi tidak ada perangkat yang online (T6). */
    offlinkanSemua: (): number => s.offlinkanSemua.run().changes,
    perbaruiTerakhirTerlihat: (id: string, waktu: number): boolean =>
      s.perbaruiTerakhirTerlihat.run(waktu, id).changes === 1,
    /**
     * Cabut token (dikeluarkan dosen). true hanya pada pencabutan pertama.
     * WAJIB (3.9c, review R3): setiap jalur pencabutan HP juga memanggil `CacheRiwayat.lupakan`
     * (rute/riwayat.ts), supaya jendela HP itu tidak tetap tampil dari simpanan riwayat.
     */
    cabutPerangkat: (id: string, waktu: number): boolean =>
      s.cabutPerangkat.run(waktu, id).changes === 1,
    /**
     * Keluarkan beberapa HP sesi ini: cabut + peristiwa "dikeluarkan" dalam satu transaksi (K11).
     * ID yang sudah dicabut atau bukan milik sesi dilewati. Hasil: ID yang dicabut sekarang.
     * WAJIB (3.9c, review R3): pemanggil juga memanggil `CacheRiwayat.lupakan(sesiId)`.
     */
    keluarkanPerangkat: (sesiId: string, ids: readonly string[], waktu: number): string[] =>
      ids.length === 0 ? [] : keluarkanPerangkat(sesiId, ids, waktu),
    /**
     * Ganti nama (dosen). Kerangka ikut diperbarui; bentrok kerangka → SqliteError UNIQUE.
     * false bila perangkat tidak ada atau sudah dicabut (review 3.2, R2-b).
     */
    gantiNama: (id: string, nama: string): boolean =>
      s.gantiNama.run(nama, kerangkaNama(nama), id).changes === 1,

    // --- perangkat virtual (tugas 3.9a) ---
    /**
     * Tambah perangkat virtual (jenis 'virtual', platform 'sim') + satu peristiwa ringkas, dalam
     * satu transaksi. `tokenHash` sengaja bukan hash token mana pun: perangkat virtual tidak login.
     */
    tambahVirtual: (sesiId: string, ids: readonly string[], tokenHash: string, waktu: number): void => {
      if (ids.length > 0) tambahVirtual(sesiId, ids, tokenHash, waktu);
    },
    /** ID perangkat virtual sesi ini yang belum dicabut, urut pembuatan. */
    idVirtualAktif: (sesiId: string): string[] => s.idVirtualAktif.all(sesiId).map((r) => r.id),
    /** Cabut semua perangkat virtual aktif sesi ini (+ satu peristiwa ringkas). Hasil: ID yang dicabut. */
    hapusVirtual: (sesiId: string, waktu: number): string[] => hapusVirtual(sesiId, waktu),

    // --- jendela_aktivitas ---
    sisipkanBanyakJendela: (daftar: readonly BarisJendela[]): number =>
      daftar.length === 0 ? 0 : sisipkanBanyakJendela(daftar),
    /**
     * Simpan batch ingest: jendela + terakhir_terlihat (perangkat → waktu server terakhir) dalam
     * satu transaksi. terakhir_terlihat perangkat yang sudah dicabut tidak diubah.
     */
    simpanBatch: (jendela: readonly BarisJendela[], terlihat: ReadonlyMap<string, number>): number =>
      jendela.length === 0 && terlihat.size === 0 ? 0 : simpanBatch(jendela, terlihat),

    // --- peristiwa ---
    catatPeristiwa(p: PeristiwaBaru): void {
      catat(p);
    },
    peristiwaTerbaru: (sesiId: string, batas: number): BarisPeristiwa[] =>
      s.peristiwaTerbaru.all(sesiId, batas),

    // --- riwayat (tugas 3.9c) ---
    /**
     * Ringkasan jendela per kotak waktu (server) untuk grafik panel dosen. Hanya kotak yang berisi
     * data; HP asli yang belum dikeluarkan; jendela di luar [dari, akhir] tidak ikut. `dari`
     * (bawaan `mulai`) dipakai CacheRiwayat untuk menghitung kotak terbaru saja; indeks kotak
     * tetap dihitung dari `mulai`.
     */
    riwayatJendela: (sesiId: string, r: RentangRiwayat, dari: number = r.mulai): BarisKotakRiwayat[] =>
      s.riwayatJendela.all({ sesi: sesiId, ...r, dari }),
    /** Semua tantangan sesi ini (termasuk batal), urut waktu mulai. */
    tantanganSesi: (sesiId: string): BarisTantangan[] => s.tantanganSesi.all(sesiId),

    // --- ekspor CSV (tugas 3.9d) ---
    /**
     * Foto awal ekspor: batas id jendela (jendela yang masuk sesudahnya tidak ikut) dan perangkat
     * belum dicabut yang punya data sampai batas itu, urut bergabung. Perangkat virtual hanya
     * punya jendela bila SIMPAN_VIRTUAL=1.
     */
    fotoEkspor: (sesiId: string): { maks: number; perangkat: { id: string; jenis: JenisPerangkat }[] } => {
      const maks = s.idJendelaTerakhir.get()?.maks ?? 0;
      return { maks, perangkat: s.perangkatEkspor.all({ sesi: sesiId, maks }) };
    },
    /** Paling banyak `batas` jendela sesi ini sesudah `dari`, dengan id ≤ `maks`, urut waktu server. */
    potonganEkspor: (sesiId: string, maks: number, dari: PosisiEkspor, batas: number): BarisEkspor[] =>
      s.potonganEkspor.all({ sesi: sesiId, maks, t: dari.t, id: dari.id, batas }),

    // --- statistik (tugas 3.7b) ---
    daftarSesiAktif: (): BarisSesi[] => s.daftarSesiAktif.all(),
    /** D1: perangkat berstatus 'online' (bukan 'latar'), belum dicabut. */
    hitungOnline: (sesiId: string, jenis: JenisPerangkat): number =>
      s.hitungOnline.get(sesiId, jenis)?.jumlah ?? 0,
    /** Nama panggilan + jenis perangkat aktif (tanpa token_hash) untuk leaderboard. */
    namaPerangkatSesi: (sesiId: string) => s.namaPerangkatSesi.all(sesiId),
    /** D6: total langkah/lompatan tersimpan per perangkat (belum dicabut), untuk pemulihan saat menyala. */
    totalPerPerangkat: (sesiId: string) => s.totalPerPerangkat.all(sesiId),
  };
}

export type Repositori = ReturnType<typeof buatRepositori>;
