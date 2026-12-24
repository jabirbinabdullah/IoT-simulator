/**
 * Ingest (L3, tugas 3.6): menerima telemetri/status yang SUDAH lolos ACL, lalu
 *
 *   ember pesan per perangkat (K2) ──► periksaPesan (JSON + zod + B10 ts) ──►
 *     telemetri: potong langkah/lompatan menurut jam server (K3), lacak seq (K4), latensi (K6)
 *                ──► antrean memori ──(tiap 1 dtk)──► SQLite, satu transaksi (ADR-005)
 *     status:    online/latar/offline ──► DB + peristiwa, hanya bila status berubah (K5)
 *
 * Semua waktu memakai jam server (B10). Penolakan dicatat tolak_skema / tolak_rate, paling
 * banyak 1× per menit per perangkat per alasan (peredam), tanpa nilai masukan (B2).
 *
 * API `terima()` juga akan dipakai perangkat virtual (tugas 3.9), supaya jalurnya sama.
 */
import { JENDELA_MIN_MS, type Aktivitas } from "@iot/shared";
import type { BarisJendela, JenisPeristiwa, Repositori, StatusPerangkat } from "../db/repositori.js";
import { EmberToken } from "../keamanan/pembatas-laju.js";
import { PeredamPeristiwa } from "../keamanan/peredam-peristiwa.js";
import { hitungAman, type Penghitung } from "../statistik/penghitung.js";
import { periksaPesan, type JenisMasuk } from "./periksa-pesan.js";

/** K2: ember pesan per perangkat. Normal 0,5 pesan/dtk; store-and-forward ≤ 30 jendela sekaligus. */
export const BATAS_PESAN_PERANGKAT = { kapasitas: 40, isiPerDetik: 2 };
/**
 * Ember KERAS per perangkat (review 3.6, T2): bila habis, koneksi diputus. HP asli tidak pernah
 * mendekati angka ini; ember ini menghentikan banjir paket yang tetap memakan CPU broker
 * meskipun isinya dibuang.
 */
export const BATAS_KERAS_PERANGKAT = { kapasitas: 200, isiPerDetik: 10 };
/** Celah seq lebih besar dari ini dianggap reset, bukan pesan hilang (review 3.6, T3). */
export const CELAH_SEQ_MAKS = 1000;
/** Peristiwa status online/latar/offline paling banyak 1 baris per 30 dtk per perangkat (review 3.6, T1). */
export const SELANG_PERISTIWA_STATUS_MS = 30_000;
/** K3 / B10: batas langkah dan lompatan menurut jam server (kapasitas ±1 menit). */
export const BATAS_LANGKAH = { kapasitas: 240, isiPerDetik: 4 };
export const BATAS_LOMPATAN = { kapasitas: 180, isiPerDetik: 3 };
/** Antrean jendela dibatasi supaya memori laptop aman bila DB macet (±10 dtk untuk 1000 perangkat). */
export const MAKS_ANTREAN = 10_000;
/** Selang penulisan batch ke DB. */
export const SELANG_FLUSH_MS = 1000;
/** K6: latensi dibatasi 0–60 detik. */
export const LATENSI_MAKS_MS = 60_000;

/**
 * U1 (re-review 3.6): celah seq terbesar yang masih dihitung "hilang". HP mengirim paling cepat
 * satu jendela per JENDELA_MIN_MS, jadi sejak telemetri sah terakhir paling banyak
 * floor(selang / JENDELA_MIN_MS) + 1 jendela yang bisa terlewat; tetap dibatasi CELAH_SEQ_MAKS.
 */
function celahBoleh(k: KeadaanPerangkat, kini: number): number {
  if (k.telemetriTerakhir === null) return 1;
  const selang = Math.max(0, kini - k.telemetriTerakhir);
  return Math.min(CELAH_SEQ_MAKS, Math.floor(selang / JENDELA_MIN_MS) + 1);
}

export interface IdentitasPerangkat {
  sesiId: string;
  perangkatId: string;
  /**
   * Perangkat virtual (tugas 3.9b, T10): jalurnya sama dengan HP (ember, zod, K3, seq), tetapi
   * tanpa baris peristiwa status per perangkat, tanpa kait tantangan (K8), dan jendelanya hanya
   * disimpan ke DB bila SIMPAN_VIRTUAL=1. Diisi server (broker), tidak pernah dari isi pesan.
   */
  virtual?: true;
}

export type HasilTerima =
  | { ok: true }
  /** putus = true: broker wajib memutus koneksi (ember keras habis, T2) */
  | { ok: false; jenis: "tolak_skema" | "tolak_rate"; alasan: string; putus?: true };

/** Keadaan satu perangkat di memori (dibaca statistik/metrik di tugas 3.7). */
export interface KeadaanPerangkat {
  sesiId: string;
  /** status menurut server (K5) */
  status: StatusPerangkat;
  /** seq terbesar di koneksi ini; null = belum ada (direset tiap koneksi baru, K4) */
  seqMaks: number | null;
  /** selisih jam dari status online HP (server − HP), null bila tidak dikirim */
  offsetJamMs: number | null;
  /** total langkah/lompatan yang sah (sudah dipotong, tanpa pesan terlambat) */
  langkahTotal: number;
  lompatanTotal: number;
  /** sisa izin langkah/lompatan (ember jam server, K3) */
  izinLangkah: number;
  izinLompatan: number;
  izinWaktu: number;
  aktivitasTerakhir: Aktivitas | null;
  /** waktu server telemetri sah terakhir */
  telemetriTerakhir: number | null;
  /** jumlah pesan yang hilang (celah seq) dan yang terlambat (seq ≤ seqMaks) */
  hilang: number;
  terlambat: number;
  /** jumlah telemetri BARU yang diterima (penyebut persentase hilang, 3.7b) */
  diterima: number;
  latensiTerakhirMs: number | null;
  /** T7 (3.7b): ≤ RIWAYAT_LATENSI latensi terakhir; statistik memakai mediannya per perangkat */
  latensiRiwayat: number[];
  /** perangkat virtual (3.9b): tandanya diingat supaya jalur tanpa identitas (selesaiSesi) tahu */
  virtual?: true;
}

/** Jumlah latensi terakhir yang disimpan per perangkat (T7, 3.7b). */
export const RIWAYAT_LATENSI = 20;

interface DataTolak {
  sesiId: string;
  perangkatId: string;
  jenis: "tolak_skema" | "tolak_rate";
  detail: Record<string, string | number>;
}

export interface OpsiIngest {
  repo: Repositori;
  jam: () => number;
  /** dipanggil bila penulisan batch gagal (untuk log) */
  padaGalat?: (galat: unknown, konteks: string) => void;
  /** penghitung metrik lapisan (3.7a); opsional supaya tes lama tetap sederhana */
  penghitung?: Penghitung;
  /** SIMPAN_VIRTUAL=1: jendela perangkat virtual ikut ditulis ke DB (bawaan false, tugas 3.9b) */
  simpanVirtual?: boolean;
  /**
   * Tugas 3.8b: dipanggil untuk setiap telemetri sah yang BARU (bukan terlambat), dengan angka
   * SETELAH dipotong K3. Identitas berasal dari koneksi yang lolos autentikasi/ACL, bukan dari
   * isi pesan. Galat di sini ditelan (dilaporkan lewat padaGalat) dan tidak pernah mengubah
   * hasil terima (gagal tertutup untuk tantangan, bukan untuk ingest).
   */
  padaTelemetri?: (p: IdentitasPerangkat, angka: { langkah: number; lompatan: number }) => void;
}

export class LayananIngest {
  private readonly keadaan = new Map<string, KeadaanPerangkat>();
  private readonly emberPesan: EmberToken;
  private readonly emberKeras: EmberToken;
  private readonly peredam: PeredamPeristiwa<DataTolak>;
  private readonly peredamStatus: PeredamPeristiwa<{ sesiId: string; perangkatId: string; status: StatusPerangkat }>;
  private antrean: BarisJendela[] = [];
  private terlihat = new Map<string, number>();
  private timer: NodeJS.Timeout | null = null;
  /** jumlah jendela yang dibuang karena antrean penuh atau batch gagal (untuk metrik 3.7) */
  dibuang = 0;

  constructor(private readonly opsi: OpsiIngest) {
    this.emberPesan = new EmberToken({ ...BATAS_PESAN_PERANGKAT, jam: opsi.jam, maksKunci: 5000 });
    this.emberKeras = new EmberToken({ ...BATAS_KERAS_PERANGKAT, jam: opsi.jam, maksKunci: 5000 });
    // T1: status di DB tetap diperbarui seketika; hanya BARIS PERISTIWA-nya yang diredam.
    // Baris sisa (dari bersihkan) memakai status terakhir + hitungan `berulang`.
    this.peredamStatus = new PeredamPeristiwa({
      jam: opsi.jam,
      selangMs: SELANG_PERISTIWA_STATUS_MS,
      catat: (d, berulang) => this.catatPeristiwa(d.sesiId, d.perangkatId, d.status, berulang > 0 ? { berulang } : null),
    });
    this.peredam = new PeredamPeristiwa<DataTolak>({
      jam: opsi.jam,
      catat: (d, berulang) =>
        this.catatPeristiwa(d.sesiId, d.perangkatId, d.jenis, berulang > 0 ? { ...d.detail, berulang } : d.detail),
    });
  }

  /** Mulai penulisan batch tiap 1 detik. */
  mulai(): void {
    if (this.timer) return;
    const t = setInterval(() => this.flush(), SELANG_FLUSH_MS);
    t.unref();
    this.timer = t;
  }

  /** Hentikan timer dan tulis sisa antrean (saat server ditutup). */
  berhenti(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.flush();
  }

  /** Pembersih berkala (tiap menit, dipanggil broker). */
  bersihkan(): void {
    this.emberPesan.bersihkan();
    this.emberKeras.bersihkan();
    this.peredam.bersihkan();
    this.peredamStatus.bersihkan();
  }

  /** Keadaan perangkat (untuk statistik 3.7 dan tes). */
  ambilKeadaan(perangkatId: string): Readonly<KeadaanPerangkat> | undefined {
    return this.keadaan.get(perangkatId);
  }

  /** Semua keadaan perangkat satu sesi. */
  *keadaanSesi(sesiId: string): Iterable<[string, Readonly<KeadaanPerangkat>]> {
    for (const [id, k] of this.keadaan) if (k.sesiId === sesiId) yield [id, k];
  }

  /** Panjang antrean yang belum ditulis (untuk tes/metrik). */
  get panjangAntrean(): number {
    return this.antrean.length;
  }

  // -------------------------------------------------------------------------
  // Koneksi (K5)
  // -------------------------------------------------------------------------

  /** Koneksi baru perangkat sudah resmi siap: status online, pelacakan seq dimulai ulang (K4). */
  koneksiBaru(p: IdentitasPerangkat): void {
    const k = this.ambilAtauBuat(p);
    k.seqMaks = null;
    this.ubahStatus(p, k, "online");
  }

  /** Koneksi perangkat putus tanpa koneksi pengganti: status offline. */
  koneksiPutus(p: IdentitasPerangkat): void {
    const k = this.keadaan.get(p.perangkatId);
    if (!k) return;
    this.ubahStatus(p, k, "offline");
  }

  /**
   * D6 (3.7b): pulihkan total langkah/lompatan dari DB saat server menyala, supaya restart di
   * tengah kuliah tidak membuat total kembali 0. Hanya untuk perangkat yang belum ada di memori.
   * Catatan: jumlah dari DB juga memuat pesan "terlambat", jadi bisa sedikit lebih besar dari
   * total sebelum restart.
   */
  pulihkanTotal(sesiId: string, baris: readonly { perangkat_id: string; langkah: number; lompatan: number }[]): void {
    for (const b of baris) {
      if (this.keadaan.has(b.perangkat_id)) continue;
      const k = this.ambilAtauBuat({ sesiId, perangkatId: b.perangkat_id });
      k.langkahTotal = b.langkah;
      k.lompatanTotal = b.lompatan;
    }
  }

  /** Perangkat dikeluarkan: lupakan keadaannya (baris antrean tetap ditulis). */
  lupakanPerangkat(perangkatId: string): void {
    this.keadaan.delete(perangkatId);
    this.emberPesan.lupakan(perangkatId);
    this.emberKeras.lupakan(perangkatId);
    // U2: hitungan status yang tertunda milik perangkat ini juga dibuang.
    this.peredamStatus.lupakan((d) => d.perangkatId === perangkatId);
  }

  /**
   * Sesi berakhir atau dihapus. Antrean ditulis dulu bila sesinya masih ada; bila sudah
   * dihapus, baris sesi itu dibuang supaya FK tidak menggagalkan batch perangkat lain.
   */
  selesaiSesi(sesiId: string): void {
    const masihAda = this.opsi.repo.ambilSesi(sesiId) !== undefined;
    if (!masihAda) {
      const sebelum = this.antrean.length;
      this.antrean = this.antrean.filter((j) => j.sesi_id !== sesiId);
      this.dibuang += sebelum - this.antrean.length;
      for (const [id, k] of this.keadaan) if (k.sesiId === sesiId) this.terlihat.delete(id);
    } else {
      this.flush();
    }
    for (const [id, k] of this.keadaan) {
      if (k.sesiId !== sesiId) continue;
      // Sesi selesai: perangkatnya tidak lagi tampak online di DB.
      // Virtual (3.9b) dilewati: offlinkanSesi di bawah meng-offline-kan semuanya dalam satu
      // UPDATE, tanpa baris peristiwa per perangkat (review keamanan 3.9b, temuan 1).
      if (masihAda && !k.virtual) this.ubahStatus({ sesiId, perangkatId: id }, k, "offline");
      this.keadaan.delete(id);
      this.emberPesan.lupakan(id);
      this.emberKeras.lupakan(id);
    }
    // T6: perangkat yang tidak ada di memori (mis. setelah server restart) juga jadi offline.
    if (masihAda) {
      try {
        this.opsi.repo.offlinkanSesi(sesiId, this.opsi.jam());
      } catch (galat) {
        this.opsi.padaGalat?.(galat, "offline-kan perangkat sesi gagal");
      }
    }
    this.peredam.lupakan((d) => d.sesiId === sesiId);
    const penghitung = this.opsi.penghitung;
    if (penghitung) hitungAman(() => penghitung.lupakan(sesiId));
    // Hitungan status yang tertunda tidak lagi berguna setelah sesi selesai.
    this.peredamStatus.lupakan((d) => d.sesiId === sesiId);
  }

  // -------------------------------------------------------------------------
  // Pesan masuk
  // -------------------------------------------------------------------------

  /** Terima satu pesan yang sudah lolos ACL. Sinkron; ok=false berarti pesan dibuang. */
  terima(p: IdentitasPerangkat, jenis: JenisMasuk, payload: Buffer): HasilTerima {
    const kini = this.opsi.jam();

    // T3 (review 3.7b): panggilan penghitung dibungkus hitungAman, supaya galat metrik tidak bisa
    // menghilangkan flag `putus` atau membuat keadaan seq berubah setengah jalan.
    const penghitung = this.opsi.penghitung;
    const hitung = (fn: (ph: Penghitung) => void): void => {
      if (penghitung) hitungAman(() => fn(penghitung));
    };

    // T2: ember keras habis → broker memutus koneksi.
    if (!this.emberKeras.ambil(p.perangkatId).boleh) {
      this.tolak(p, "tolak_rate", { alasan: "putus" });
      hitung((ph) => ph.tolak(p.sesiId, "rate"));
      return { ok: false, jenis: "tolak_rate", alasan: "putus", putus: true };
    }

    // K2: batas laju dicek SEBELUM JSON.parse, supaya banjir pesan murah ditolak.
    if (!this.emberPesan.ambil(p.perangkatId).boleh) {
      this.tolak(p, "tolak_rate", { alasan: "pesan" });
      hitung((ph) => ph.tolak(p.sesiId, "rate"));
      return { ok: false, jenis: "tolak_rate", alasan: "pesan" };
    }

    const h = periksaPesan(jenis, payload, kini);
    if (!h.ok) {
      hitung((ph) => ph.tolak(p.sesiId, "schema"));
      this.tolak(p, "tolak_skema", h.path === undefined ? { alasan: h.alasan } : { alasan: h.alasan, path: h.path });
      return { ok: false, jenis: "tolak_skema", alasan: h.alasan };
    }

    const k = this.ambilAtauBuat(p);
    if (h.jenis === "status") {
      const s = h.pesan;
      if (s.state === "online" && s.clock_offset_ms !== undefined) k.offsetJamMs = s.clock_offset_ms;
      this.ubahStatus(p, k, s.state);
      return { ok: true };
    }

    const t = h.pesan;
    // K4: celah seq = hilang; seq mundur/ganda = terlambat (disimpan, tidak masuk total).
    let terlambat = false;
    if (k.seqMaks === null || t.seq > k.seqMaks) {
      // T3 + U1: celah hanya dihitung "hilang" bila masuk akal menurut jam server: sejak telemetri
      // sah terakhir paling banyak satu jendela per JENDELA_MIN_MS (+1). Celah lebih besar dianggap
      // reset, supaya seq palsu (mis. lompat 1000 tiap pesan) tidak menggelembungkan angka "hilang".
      const celah = k.seqMaks === null ? 0 : t.seq - k.seqMaks - 1;
      if (celah > 0 && celah <= celahBoleh(k, kini)) k.hilang += celah;
      k.seqMaks = t.seq;
    } else {
      terlambat = true;
      k.terlambat++;
    }
    // 3.7a + R3: sampel dan byte mentah hanya untuk pesan BARU (seq ulangan tidak dihitung lagi);
    // penghitung membatasi n menurut window_ms dan byte mentah ≤ n × 64 (T7).
    if (!terlambat) hitung((ph) => ph.telemetri(p.sesiId, t.n, t.bytes_raw, t.window_ms));

    // K3 / B10: izin langkah/lompatan bertambah menurut jam server sejak pesan sebelumnya.
    const selang = Math.max(0, kini - k.izinWaktu) / 1000;
    k.izinLangkah = Math.min(BATAS_LANGKAH.kapasitas, k.izinLangkah + selang * BATAS_LANGKAH.isiPerDetik);
    k.izinLompatan = Math.min(BATAS_LOMPATAN.kapasitas, k.izinLompatan + selang * BATAS_LOMPATAN.isiPerDetik);
    k.izinWaktu = kini; // jam mundur: titik isi ulang ikut pindah, tanpa menambah izin (review 4.5, T1)
    const langkah = Math.min(t.steps, Math.floor(k.izinLangkah));
    const lompatan = Math.min(t.jumps, Math.floor(k.izinLompatan));
    k.izinLangkah -= langkah;
    k.izinLompatan -= lompatan;
    if (langkah < t.steps) {
      this.tolak(p, "tolak_rate", { alasan: "langkah_dipotong", dipotong: t.steps - langkah });
    }
    if (lompatan < t.jumps) {
      this.tolak(p, "tolak_rate", { alasan: "lompatan_dipotong", dipotong: t.jumps - lompatan });
    }

    if (!terlambat) {
      k.langkahTotal += langkah;
      k.lompatanTotal += lompatan;
      k.aktivitasTerakhir = t.activity;
      k.telemetriTerakhir = kini;
      // K8 (3.9): perangkat virtual tidak ikut tantangan; kaitnya tidak dipanggil sama sekali.
      if (this.opsi.padaTelemetri && !p.virtual) {
        try {
          this.opsi.padaTelemetri(p, { langkah, lompatan });
        } catch (galat) {
          this.opsi.padaGalat?.(galat, "kait telemetri (tantangan) gagal");
        }
      }
    }

    // K6: latensi = terima − (ts HP + selisih jam), dibatasi 0–60 dtk; null tanpa selisih jam.
    const latensi =
      k.offsetJamMs === null ? null : Math.min(LATENSI_MAKS_MS, Math.max(0, kini - (t.ts + k.offsetJamMs)));
    k.latensiTerakhirMs = latensi;
    if (!terlambat) {
      k.diterima++;
      if (latensi !== null) {
        k.latensiRiwayat.push(latensi);
        if (k.latensiRiwayat.length > RIWAYAT_LATENSI) k.latensiRiwayat.shift();
      }
    }

    // 3.9b: jendela virtual (dan terakhir_terlihat-nya) hanya ditulis ke DB bila SIMPAN_VIRTUAL=1,
    // supaya 1000 perangkat virtual tidak membuat database membengkak (skema-database.md).
    if (p.virtual && !this.opsi.simpanVirtual) return { ok: true };
    if (this.antrean.length >= MAKS_ANTREAN) {
      this.dibuang++;
    } else {
      this.antrean.push({
        sesi_id: p.sesiId,
        perangkat_id: p.perangkatId,
        seq: t.seq,
        ts_perangkat: t.ts,
        diterima_pada: kini,
        aktivitas: t.activity,
        keyakinan: t.confidence,
        langkah,
        lompatan,
        mag_rata: t.mag_mean,
        mag_std: t.mag_std,
        frek_dominan: t.dom_freq_hz,
        puncak_g: t.peak_g,
        min_g: t.min_g,
        // S-2 (C13): dibulatkan ke 0,1 di server juga; klien buatan sendiri bisa mengirim nilai presisi.
        baterai: t.battery === null ? null : Math.round(t.battery * 10) / 10,
        bytes_mentah: t.bytes_raw,
        bytes_terkirim: payload.length,
        latensi_ms: latensi,
      });
    }
    this.terlihat.set(p.perangkatId, kini);
    return { ok: true };
  }

  /** Tulis antrean ke DB dalam satu transaksi. Gagal → batch dibuang dan dicatat ke log. */
  flush(): void {
    if (this.antrean.length === 0 && this.terlihat.size === 0) return;
    const jendela = this.antrean;
    const terlihat = this.terlihat;
    this.antrean = [];
    this.terlihat = new Map();
    let berhasil = false;
    try {
      this.opsi.repo.simpanBatch(jendela, terlihat);
      berhasil = true;
    } catch (galat) {
      this.dibuang += jendela.length;
      this.opsi.padaGalat?.(galat, "simpan batch ingest gagal");
    }
    // 3.7a + R2: baris DB per sesi dihitung DI LUAR try simpan, supaya galat penghitung tidak
    // tercatat sebagai "batch gagal" padahal barisnya sudah tertulis.
    const penghitung = this.opsi.penghitung;
    if (berhasil && penghitung) {
      try {
        const perSesi = new Map<string, number>();
        for (const j of jendela) perSesi.set(j.sesi_id, (perSesi.get(j.sesi_id) ?? 0) + 1);
        for (const [sesiId, jumlah] of perSesi) penghitung.barisDb(sesiId, jumlah);
      } catch {
        // metrik tidak boleh mengganggu ingest
      }
    }
  }

  // -------------------------------------------------------------------------

  private ambilAtauBuat(p: IdentitasPerangkat): KeadaanPerangkat {
    let k = this.keadaan.get(p.perangkatId);
    if (!k) {
      k = {
        sesiId: p.sesiId,
        status: "offline",
        seqMaks: null,
        offsetJamMs: null,
        langkahTotal: 0,
        lompatanTotal: 0,
        izinLangkah: BATAS_LANGKAH.kapasitas,
        izinLompatan: BATAS_LOMPATAN.kapasitas,
        izinWaktu: this.opsi.jam(),
        aktivitasTerakhir: null,
        telemetriTerakhir: null,
        hilang: 0,
        terlambat: 0,
        diterima: 0,
        latensiTerakhirMs: null,
        latensiRiwayat: [],
      };
      this.keadaan.set(p.perangkatId, k);
    }
    // 3.10 (temuan T2): keadaan bisa sudah ada tanpa tanda virtual, mis. dibuat pulihkanTotal saat
    // server menyala (SIMPAN_VIRTUAL=1). Tanda dipasang begitu identitas virtual pertama datang
    // (virtualOnline / terbitkanVirtual), supaya selesaiSesi tidak menulis peristiwa per perangkat.
    if (p.virtual) k.virtual = true;
    return k;
  }

  /** Ubah status hanya bila berubah; DB menolak perangkat yang sudah dicabut (MUST-DO 3.2). */
  private ubahStatus(p: IdentitasPerangkat, k: KeadaanPerangkat, status: StatusPerangkat): void {
    if (k.status === status) return;
    k.status = status;
    const kini = this.opsi.jam();
    try {
      // 3.9b: status virtual tetap ditulis ke DB (online.virtual dihitung dari sana, D1), tetapi
      // tanpa baris peristiwa per perangkat, supaya log proyektor tidak dibanjiri 1000 baris.
      if (this.opsi.repo.perbaruiStatusPerangkat(p.perangkatId, status, kini) && !p.virtual && !k.virtual) {
        this.peredamStatus.lapor(p.perangkatId, { sesiId: p.sesiId, perangkatId: p.perangkatId, status });
      }
    } catch (galat) {
      this.opsi.padaGalat?.(galat, "perbarui status perangkat gagal");
    }
  }

  private tolak(p: IdentitasPerangkat, jenis: DataTolak["jenis"], detail: DataTolak["detail"]): void {
    this.peredam.lapor(`${p.perangkatId}:${jenis}:${detail.alasan}`, {
      sesiId: p.sesiId,
      perangkatId: p.perangkatId,
      jenis,
      detail,
    });
  }

  private catatPeristiwa(
    sesiId: string,
    perangkatId: string,
    jenis: JenisPeristiwa,
    detail: Record<string, string | number> | null,
  ): void {
    try {
      this.opsi.repo.catatPeristiwa({ sesi_id: sesiId, perangkat_id: perangkatId, waktu: this.opsi.jam(), jenis, detail });
    } catch {
      // Sesi bisa saja baru dihapus; mencatat peristiwa tidak boleh menggagalkan ingest.
    }
  }
}
