/**
 * Mesin tantangan (L3, tugas 3.8a): "mesin aturan" kelas. Modul murni — tidak menyentuh MQTT
 * atau DB. Setiap pemanggilan mengembalikan daftar AKSI; penyambung (3.8b) yang mengubahnya
 * menjadi perintah/siaran MQTT dan baris DB.
 *
 *   POST tantangan ──► mulai()          ──► tantangan aktif per sesi (satu saja, K5)
 *   ingest (telemetri sah, HP asli) ──► telemetri() ──► progres (plafon T8) ──► aksi "hp_selesai"
 *   Agregator tiap 1 dtk ──► periksa()  ──► semua_diam tercapai / waktu habis ──► aksi "berakhir"
 *   Agregator ──► ringkasan() / leaderboard()  (statistik.challenge, D2/K2, rules_fired K7)
 *
 * Aturan yang disetujui lead (arsitektur.md §5 dan §8, keputusan 3.8 K1–K8):
 * - T8/K1: progres tiap HP paling banyak PLAFON_PER_DETIK unit per detik sejak titik mulainya,
 *   mulai dari 0. Titik mulai = maks(mulai tantangan, telemetri pertama HP itu − JEDA_AWAL_MS).
 *   Kelebihan DIBUANG (tidak ditabung), jadi izin awal ingest (240/180) tidak bisa dipakai untuk
 *   menyelesaikan tantangan dalam satu pesan, juga oleh HP yang baru join di tengah tantangan.
 * - K2: leaderboard tantangan = yang selesai menurut urutan selesai, lalu sisanya menurut progres
 *   (nilai sama → peringkat sama). semua_diam memakai leaderboard biasa (null di sini).
 * - K4: semua_diam berhasil bila ≥ 90 % HP online diam selama `target` detik berturut-turut, dan
 *   minimal 1 HP online.
 * - K5: satu tantangan per sesi. K7: rules_fired = total sejak sesi mulai. K8: hanya HP asli
 *   (penyambung hanya meneruskan telemetri HP asli).
 * Jam selalu jam server (B10).
 */
import type { JENIS_TANTANGAN } from "@iot/shared";
import { BATAS_LANGKAH, BATAS_LOMPATAN } from "../ingest/layanan-ingest.js";

export type JenisTantangan = (typeof JENIS_TANTANGAN)[number];

/**
 * T8/K1: unit progres paling banyak per detik. Diambil dari laju isi ulang K3 di ingest, supaya
 * hanya ada satu sumber angka (review 3.8a, R3).
 */
export const PLAFON_PER_DETIK: Readonly<Record<"lompat_n" | "langkah_n", number>> = {
  lompat_n: BATAS_LOMPATAN.isiPerDetik,
  langkah_n: BATAS_LANGKAH.isiPerDetik,
};
/** K1: telemetri pertama mewakili satu jendela (± 2 dtk) yang sudah berlalu. */
export const JEDA_AWAL_MS = 2000;
/** K4: porsi minimal HP online yang diam. */
export const AMBANG_DIAM = 0.9;
/**
 * S4 (review 3.8a): semua_diam hanya bisa berhasil bila HP online paling sedikit setengah dari
 * jumlah online saat tantangan dimulai (kelas tidak bisa "menang" dengan menutup aplikasi).
 */
export const PORSI_ONLINE_MIN = 0.5;

export interface MulaiTantangan {
  id: string;
  kind: JenisTantangan;
  target: number;
  durasiMs: number;
  /** HP asli online (D1) saat tantangan dimulai; dasar syarat S4 untuk semua_diam */
  onlineAwal: number;
}

export interface TantanganAktif {
  id: string;
  kind: JenisTantangan;
  target: number;
  mulaiPada: number;
  endsAt: number;
  onlineAwal: number;
}

export interface HasilPerangkat {
  perangkatId: string;
  progres: number;
  selesaiPada: number | null;
  rank: number | null;
}

/** Ringkasan tantangan yang berakhir, untuk siaran dan DB. */
export interface TantanganBerakhir {
  tantangan: TantanganAktif;
  status: "selesai" | "batal";
  /** hanya untuk semua_diam yang selesai (bukan batal) */
  success?: boolean;
  waktu: number;
  hasil: HasilPerangkat[];
}

export type Aksi =
  | { jenis: "hp_selesai"; sesiId: string; tantanganId: string; perangkatId: string; rank: number; progres: number; waktu: number }
  | ({ jenis: "berakhir"; sesiId: string } & TantanganBerakhir);

export type HasilMulai = { ok: true; tantangan: TantanganAktif } | { ok: false; alasan: "tantangan_berjalan" };

/** Keadaan kelas yang diberikan Agregator tiap detik (D1 + D3). */
export interface KeadaanKelas {
  /** HP asli berstatus online (D1) */
  online: number;
  /** HP asli online yang aktivitas terakhirnya (≤ 10 dtk, D3) `diam` */
  diam: number;
}

export interface EntriLeaderboard {
  nickname: string;
  value: number;
  rank: number;
}

interface ProgresPerangkat {
  titikMulai: number;
  progres: number;
  selesaiPada: number | null;
  rank: number | null;
}

interface KeadaanSesi {
  tantangan: TantanganAktif | null;
  progres: Map<string, ProgresPerangkat>;
  urutanSelesai: number;
  /** semua_diam: waktu pertama syarat terpenuhi tanpa terputus; null = belum/terputus */
  diamSejak: number | null;
  /**
   * S2 (review 3.8a): perangkat yang sudah dikeluarkan di sesi ini. Telemetri yang masih dalam
   * perjalanan tidak boleh menghidupkan progresnya lagi. Ukurannya dibatasi jumlah perangkat sesi.
   */
  dikeluarkan: Set<string>;
  /** K7: total sejak sesi mulai */
  rulesFired: number;
}

export class MesinTantangan {
  private readonly sesi = new Map<string, KeadaanSesi>();

  constructor(private readonly jam: () => number) {}

  /** Mulai tantangan; ditolak bila sesi ini masih punya tantangan berjalan (K5). */
  mulai(sesiId: string, m: MulaiTantangan): HasilMulai {
    const s = this.ambilAtauBuat(sesiId);
    if (s.tantangan) return { ok: false, alasan: "tantangan_berjalan" };
    const kini = this.jam();
    const tantangan: TantanganAktif = {
      id: m.id,
      kind: m.kind,
      target: m.target,
      mulaiPada: kini,
      endsAt: kini + m.durasiMs,
      onlineAwal: Math.max(0, m.onlineAwal),
    };
    s.tantangan = tantangan;
    s.progres = new Map();
    s.urutanSelesai = 0;
    s.diamSejak = null;
    return { ok: true, tantangan: { ...tantangan } };
  }

  /** Batalkan tantangan berjalan (dosen, sesi berakhir); null bila tidak ada. */
  batal(sesiId: string): TantanganBerakhir | null {
    const s = this.sesi.get(sesiId);
    if (!s?.tantangan) return null;
    return this.akhiri(s, "batal", undefined, this.jam());
  }

  aktif(sesiId: string): Readonly<TantanganAktif> | null {
    return this.sesi.get(sesiId)?.tantangan ?? null;
  }

  /**
   * Telemetri sah dan BARU (bukan terlambat) dari satu HP asli, dengan angka SETELAH dipotong K3.
   * Mengembalikan aksi "hp_selesai" bila HP ini baru saja mencapai target.
   */
  telemetri(sesiId: string, perangkatId: string, angka: { langkah: number; lompatan: number }): Aksi[] {
    const s = this.sesi.get(sesiId);
    const t = s?.tantangan;
    if (!s || !t || t.kind === "semua_diam" || s.dikeluarkan.has(perangkatId)) return [];
    const kini = this.jam();
    // Waktu habis: tidak dihitung lagi walau periksa() belum sempat berjalan.
    if (kini >= t.endsAt || kini < t.mulaiPada) return [];

    let p = s.progres.get(perangkatId);
    if (!p) {
      p = { titikMulai: Math.max(t.mulaiPada, kini - JEDA_AWAL_MS), progres: 0, selesaiPada: null, rank: null };
      s.progres.set(perangkatId, p);
    }
    if (p.selesaiPada !== null) return [];

    const unit = t.kind === "lompat_n" ? angka.lompatan : angka.langkah;
    // R1 (review 3.8a): bila jam server mundur, plafon tidak negatif dan progres tidak pernah turun.
    const plafon = Math.max(0, Math.floor((PLAFON_PER_DETIK[t.kind] * (kini - p.titikMulai)) / 1000));
    // Kelebihan dibuang, tidak ditabung (T8). Angka aneh (negatif/NaN) dianggap 0.
    const tambah = Number.isFinite(unit) && unit > 0 ? Math.floor(unit) : 0;
    p.progres = Math.max(p.progres, Math.min(p.progres + tambah, plafon, t.target));

    if (p.progres < t.target) return [];
    p.selesaiPada = kini;
    p.rank = ++s.urutanSelesai;
    s.rulesFired++;
    return [
      { jenis: "hp_selesai", sesiId, tantanganId: t.id, perangkatId, rank: p.rank, progres: p.progres, waktu: kini },
    ];
  }

  /** Dipanggil Agregator tiap 1 dtk: semua_diam tercapai (K4) atau waktu habis. */
  periksa(sesiId: string, kelas: KeadaanKelas): Aksi[] {
    const s = this.sesi.get(sesiId);
    const t = s?.tantangan;
    if (!s || !t) return [];
    const kini = this.jam();

    if (t.kind === "semua_diam") {
      const terpenuhi =
        kelas.online >= Math.max(1, PORSI_ONLINE_MIN * t.onlineAwal) &&
        kelas.diam >= AMBANG_DIAM * kelas.online;
      if (!terpenuhi) s.diamSejak = null;
      else {
        s.diamSejak ??= kini;
        if (kini - s.diamSejak >= t.target * 1000 && kini <= t.endsAt) {
          s.rulesFired++;
          return [{ jenis: "berakhir", sesiId, ...this.akhiri(s, "selesai", true, kini) }];
        }
      }
    }
    if (kini >= t.endsAt) {
      s.rulesFired++;
      const success = t.kind === "semua_diam" ? false : undefined;
      return [{ jenis: "berakhir", sesiId, ...this.akhiri(s, "selesai", success, kini) }];
    }
    return [];
  }

  /** Untuk statistik.challenge; null bila tidak ada tantangan berjalan. */
  ringkasan(sesiId: string): { id: string; kind: JenisTantangan; target: number; completed: number; ends_at: number } | null {
    const s = this.sesi.get(sesiId);
    const t = s?.tantangan;
    if (!s || !t) return null;
    let completed = 0;
    for (const p of s.progres.values()) if (p.selesaiPada !== null) completed++;
    return { id: t.id, kind: t.kind, target: t.target, completed, ends_at: t.endsAt };
  }

  /**
   * K2: leaderboard selama tantangan individu. `nama` = HP asli yang belum dicabut (id → nama
   * panggilan); perangkat di luar daftar ini tidak tampil. null = pakai leaderboard biasa
   * (tidak ada tantangan, atau semua_diam).
   */
  leaderboard(sesiId: string, nama: ReadonlyMap<string, string>, maks: number): EntriLeaderboard[] | null {
    const s = this.sesi.get(sesiId);
    const t = s?.tantangan;
    if (!s || !t || t.kind === "semua_diam") return null;

    const selesai: { nickname: string; value: number; urutan: number }[] = [];
    const belum: { nickname: string; value: number }[] = [];
    for (const [id, p] of s.progres) {
      const n = nama.get(id);
      if (n === undefined || p.progres <= 0) continue;
      if (p.rank !== null) selesai.push({ nickname: n, value: p.progres, urutan: p.rank });
      else belum.push({ nickname: n, value: p.progres });
    }
    selesai.sort((a, b) => a.urutan - b.urutan);
    belum.sort((a, b) => b.value - a.value || a.nickname.localeCompare(b.nickname));

    const hasil: EntriLeaderboard[] = [];
    // Peringkat dihitung ulang dari posisi, jadi HP yang dikeluarkan tidak meninggalkan celah.
    for (const e of selesai) {
      if (hasil.length >= maks) return hasil;
      hasil.push({ nickname: e.nickname, value: e.value, rank: hasil.length + 1 });
    }
    for (let i = 0; i < belum.length && hasil.length < maks; i++) {
      const e = belum[i]!;
      const rank = i > 0 && belum[i - 1]!.value === e.value ? hasil[hasil.length - 1]!.rank : hasil.length + 1;
      hasil.push({ nickname: e.nickname, value: e.value, rank });
    }
    return hasil;
  }

  /** K7: jumlah aturan yang terpicu sejak sesi mulai. */
  rulesFired(sesiId: string): number {
    return this.sesi.get(sesiId)?.rulesFired ?? 0;
  }

  /**
   * Perangkat dikeluarkan: progresnya dibuang (tidak tampil lagi, tidak ditulis ke DB), dan
   * telemetri berikutnya dari ID itu diabaikan selama sesi ini (S2). Sesi tanpa keadaan di mesin
   * tidak dibuatkan entri: tantangan berikutnya hanya bisa dimulai dosen, dan perangkat yang sudah
   * dicabut tidak bisa login lagi.
   */
  lupakanPerangkat(sesiId: string, perangkatId: string): void {
    const s = this.sesi.get(sesiId);
    if (!s) return;
    s.progres.delete(perangkatId);
    s.dikeluarkan.add(perangkatId);
  }

  /**
   * Sesi berakhir/dihapus: tantangan berjalan dibatalkan (dikembalikan untuk ditulis ke DB),
   * lalu semua keadaan sesi dibuang.
   */
  selesaiSesi(sesiId: string): TantanganBerakhir | null {
    const berakhir = this.batal(sesiId);
    this.sesi.delete(sesiId);
    return berakhir;
  }

  private akhiri(s: KeadaanSesi, status: "selesai" | "batal", success: boolean | undefined, waktu: number): TantanganBerakhir {
    const tantangan = s.tantangan!;
    const hasil: HasilPerangkat[] = [];
    for (const [perangkatId, p] of s.progres) {
      hasil.push({ perangkatId, progres: p.progres, selesaiPada: p.selesaiPada, rank: p.rank });
    }
    s.tantangan = null;
    s.progres = new Map();
    s.diamSejak = null;
    const berakhir: TantanganBerakhir = { tantangan: { ...tantangan }, status, waktu, hasil };
    if (success !== undefined) berakhir.success = success;
    return berakhir;
  }

  private ambilAtauBuat(sesiId: string): KeadaanSesi {
    let s = this.sesi.get(sesiId);
    if (!s) {
      s = { tantangan: null, progres: new Map(), urutanSelesai: 0, diamSejak: null, rulesFired: 0, dikeluarkan: new Set() };
      this.sesi.set(sesiId, s);
    }
    return s;
  }
}
