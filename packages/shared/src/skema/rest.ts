/**
 * REST — body permintaan dan jawaban utama.
 * Dipakai server (validasi masukan) dan HP/panel dosen (bentuk data yang dikirim/diterima).
 * Acuan: docs/skema-pesan.md §7
 */
import { z } from "zod";
import { AKTIVITAS, ALFABET_KODE, PANJANG_KODE } from "../konstanta.js";
import { POLA_ID } from "../topik.js";
import { polaGetar, teksSingkat, warnaHex } from "./perintah.js";
import {
  cacah,
  idPendek,
  jenisTantangan,
  namaPanggilan,
  targetTantangan,
  teksTampil,
  waktu,
} from "./umum.js";

/** ID sesi / perangkat: 8–16 karakter [a-z0-9] (sama dengan aturan topik MQTT). */
export const idEntitas = z.string().regex(POLA_ID, "ID harus 8–16 karakter [a-z0-9]");

// ---------------------------------------------------------------------------
// GET /api/info (publik)
// ---------------------------------------------------------------------------

/**
 * Info publik server. Sengaja minim: TIDAK memuat kode join atau ID sesi,
 * karena endpoint ini bisa dibuka siapa saja yang tahu URL tunnel.
 */
export const skemaInfoJawaban = z.strictObject({
  /** judul sesi yang sedang aktif; null bila belum ada sesi */
  session_title: teksTampil(80, "judul").nullable(),
  /** URL publik (tunnel) untuk QR; null bila belum diatur di .env */
  public_url: z.url({ protocol: /^https?$/ }).nullable(),
  server_time: waktu,
});

// ---------------------------------------------------------------------------
// POST /api/join
// ---------------------------------------------------------------------------

const POLA_KODE = new RegExp(`^[${ALFABET_KODE}]{${PANJANG_KODE}}$`);

/**
 * Kode join: 6 karakter dari ALFABET_KODE, tidak peka huruf besar/kecil.
 * Urutan pengecekan (review keamanan tugas 2.3):
 *   1. panjang mentah ≤ 16 (pagar murah sebelum trim),
 *   2. spasi di tepi dibuang, lalu wajib tepat 6 karakter ASCII [A-Za-z0-9],
 *   3. baru diubah ke kapital dan dicek terhadap ALFABET_KODE.
 * Langkah 2 mencegah toUpperCase() mengubah huruf non-ASCII menjadi kode sah,
 * mis. "abcdﬀ" (ligatur ﬀ) → "ABCDFF". Jadi "k7p2qx " diterima sebagai "K7P2QX".
 */
export const kodeJoin = z
  .string()
  .max(16, { abort: true })
  .trim()
  .regex(/^[A-Za-z0-9]{6}$/, { message: `kode harus ${PANJANG_KODE} karakter huruf/angka`, abort: true })
  .toUpperCase()
  .regex(POLA_KODE, `kode harus ${PANJANG_KODE} karakter dari ${ALFABET_KODE}`);

export const PLATFORM = ["android", "ios", "lainnya"] as const;
export const platform = z.enum(PLATFORM);

export const skemaJoinPermintaan = z.strictObject({
  code: kodeJoin,
  /** Saringan kata tidak pantas dan keunikan nama dikerjakan server (Fase 3). */
  nickname: namaPanggilan,
  platform,
});

export const skemaJoinJawaban = z.strictObject({
  device_id: idEntitas,
  /** token 256-bit dalam 64 karakter hex huruf kecil */
  token: z.string().regex(/^[0-9a-f]{64}$/, "token harus 64 karakter hex"),
  session_id: idEntitas,
  session_title: teksTampil(80, "judul"),
  /**
   * Nama yang benar-benar dipakai. Bisa berbeda dari isian bila nama itu sudah dipakai
   * perangkat lain di sesi yang sama (mis. "Rina" → "Rina2"; keputusan lead 3.4).
   */
  nickname: namaPanggilan,
  server_time: waktu,
  /**
   * path WebSocket MQTT, mis. "/mqtt". Tidak boleh diawali "//": new URL("//host/x", asal)
   * akan menunjuk ke host lain (review 2.9, C10).
   */
  mqtt_path: z.string().regex(/^\/(?!\/)[A-Za-z0-9/_-]*$/, "mqtt_path harus diawali satu /"),
});

// ---------------------------------------------------------------------------
// POST /api/dosen/sesi/{id}/tantangan
// ---------------------------------------------------------------------------

export const skemaTantanganPermintaan = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("mulai"),
    kind: jenisTantangan,
    /** jumlah lompatan/langkah; untuk semua_diam = lama diam (detik) */
    target: targetTantangan,
    duration_s: z.int().min(10).max(600),
  }).refine((t) => t.kind !== "semua_diam" || t.target <= t.duration_s, {
    message: "semua_diam: lama diam (target) tidak boleh melebihi duration_s",
    path: ["target"],
  }),
  z.strictObject({ action: z.literal("batal") }),
]);

// ---------------------------------------------------------------------------
// POST /api/dosen/sesi/{id}/perintah
// ---------------------------------------------------------------------------

/** Penerima: "semua" perangkat di sesi, atau satu ID perangkat. */
export const tujuanPerintah = z.union([z.literal("semua"), idEntitas]);

/**
 * Hanya getar / warna / pesan yang boleh dikirim dosen lewat endpoint ini.
 * `dikeluarkan` punya endpoint sendiri (/api/dosen/perangkat/{id}/keluarkan),
 * dan `tantangan_selesai` hanya dibuat oleh server.
 * Server lalu menambahkan v, id, ts untuk membentuk pesan MQTT (§3).
 */
export const skemaPerintahDosen = z.discriminatedUnion("type", [
  z.strictObject({ to: tujuanPerintah, type: z.literal("getar"), pattern: polaGetar }),
  z.strictObject({
    to: tujuanPerintah,
    type: z.literal("warna"),
    color: warnaHex,
    duration_ms: z.int().min(1).max(10_000),
  }),
  z.strictObject({ to: tujuanPerintah, type: z.literal("pesan"), text: teksSingkat }),
]);

/**
 * Jawaban 200 (tugas 3.8c, keputusan lead P1): `sent` = jumlah pesan MQTT yang diterbitkan
 * server. getar/warna ke "semua" = satu perintah per HP aktif (unicast), pesan ke "semua" =
 * satu siaran `pengumuman` (broadcast), ke satu HP = 1.
 */
export const skemaPerintahJawaban = z.strictObject({ sent: z.int().min(0) });

// ---------------------------------------------------------------------------
// POST /api/dosen/sesi/{id}/keluarkan-massal (tugas 3.8d, K11)
// ---------------------------------------------------------------------------

/** Paling banyak 100 ID per permintaan (K11), sama dengan kuota HP aktif per sesi. */
export const MAKS_KELUARKAN_MASSAL = 100;

/**
 * Daftar HP yang dikeluarkan sekaligus. Semua ID wajib HP asli milik sesi `{id}`; satu ID yang
 * tidak dikenal membuat seluruh permintaan ditolak. ID ganda dihitung sekali.
 */
export const skemaKeluarkanMassal = z.strictObject({
  device_ids: z.array(idEntitas).min(1).max(MAKS_KELUARKAN_MASSAL),
});

// ---------------------------------------------------------------------------
// PATCH /api/dosen/perangkat/{id} (tugas 3.8d, K12)
// ---------------------------------------------------------------------------

/** Ganti nama panggilan yang tidak pantas. Aturan nama sama dengan join (skema namaPanggilan). */
export const skemaGantiNama = z.strictObject({ nickname: namaPanggilan });

/** Jawaban 200: nama yang dipakai (sudah dinormalisasi NFKC). */
export const skemaGantiNamaJawaban = z.strictObject({ device_id: idEntitas, nickname: namaPanggilan });

/** `removed` = baru dicabut sekarang; `skipped` = sudah dikeluarkan sebelumnya. */
export const skemaKeluarkanMassalJawaban = z.strictObject({
  removed: z.int().min(0),
  skipped: z.int().min(0),
});

// ---------------------------------------------------------------------------
// POST / DELETE /api/dosen/sesi/{id}/virtual (tugas 3.9a)
// ---------------------------------------------------------------------------

/** Paling banyak 1000 perangkat virtual aktif per sesi (arsitektur.md §11). */
export const MAKS_VIRTUAL_AKTIF = 1000;

/** Tambah `count` perangkat virtual ke sesi aktif. */
export const skemaBuatVirtual = z.strictObject({
  count: z.int().min(1).max(MAKS_VIRTUAL_AKTIF),
});

/** Jawaban 201: `created` = baru dibuat, `total` = perangkat virtual aktif di sesi itu sekarang. */
export const skemaBuatVirtualJawaban = z.strictObject({
  created: z.int().min(1),
  total: z.int().min(0),
});

/** Jawaban 200 DELETE: jumlah perangkat virtual yang dihapus (dicabut) sekarang. */
export const skemaHapusVirtualJawaban = z.strictObject({ removed: z.int().min(0) });

// ---------------------------------------------------------------------------
// GET /api/dosen/sesi/{id}/perangkat (tugas 3.9e, P9 + Q1–Q5)
// ---------------------------------------------------------------------------

/**
 * Satu perangkat seperti yang dilihat panel dosen. TANPA token_hash, baterai (C13), dan kerangka
 * nama. Angka langsung (aktivitas, langkah, % hilang, latensi) berasal dari memori server:
 * null bila belum ada (HP baru, dikeluarkan, sesi selesai, atau setelah restart).
 */
const perangkatDosen = z.strictObject({
  device_id: idEntitas,
  nickname: namaPanggilan,
  kind: z.enum(["hp", "virtual"]),
  /** "sim" hanya untuk perangkat virtual */
  platform: z.enum([...PLATFORM, "sim"]),
  status: z.enum(["online", "offline", "latar"]),
  joined_at: waktu,
  last_seen: waktu.nullable(),
  /** diisi bila HP sudah dikeluarkan (Q2); virtual yang dihapus tidak ditampilkan */
  removed_at: waktu.nullable(),
  activity: z.enum(AKTIVITAS).nullable(),
  steps: cacah.nullable(),
  jumps: cacah.nullable(),
  /** persentase pesan hilang (celah seq) 0–100, dua desimal (sama dengan metrik) */
  loss_pct: z.number().min(0).max(100).nullable(),
  /** median latensi terakhir (ms, dibulatkan) */
  latency_ms: cacah.nullable(),
});

/** Jawaban 200. Urut menurut waktu bergabung (Q4), tanpa paging. */
export const skemaDaftarPerangkatJawaban = z.strictObject({
  session_id: idEntitas,
  status: z.enum(["aktif", "selesai"]),
  counts: z.strictObject({
    /** HP yang belum dikeluarkan */
    hp: cacah,
    hp_online: cacah,
    hp_removed: cacah,
    /** virtual aktif (belum dihapus) */
    virtual: cacah,
    virtual_online: cacah,
  }),
  devices: z.array(perangkatDosen),
});

// ---------------------------------------------------------------------------
// GET /api/dosen/sesi/{id}/riwayat (tugas 3.9c, P5)
// ---------------------------------------------------------------------------

/** Lebar kotak waktu yang boleh dipilih panel (detik). */
export const PILIHAN_BUCKET = [10, 30, 60, 300] as const;

/** Paling banyak 1000 kotak per jawaban; lebih dari itu → 400 (panel memilih kotak lebih lebar). */
export const MAKS_KOTAK_RIWAYAT = 1000;

const bucketS = z.union(PILIHAN_BUCKET.map((b) => z.literal(b)));

/**
 * Query string riwayat. Nilai dari URL berupa teks, jadi hanya "10", "30", "60", "300" yang
 * diterima (tanpa spasi, nol di depan, desimal, atau parameter ganda). Bawaan 60.
 */
export const skemaRiwayatKueri = z.strictObject({
  bucket_s: z
    .enum(PILIHAN_BUCKET.map(String) as ["10", "30", "60", "300"])
    .optional()
    .transform((b) => (b === undefined ? 60 : Number(b)) as (typeof PILIHAN_BUCKET)[number]),
});

/** Satu kotak waktu. Hanya HP asli yang belum dikeluarkan; tanpa nama/ID perangkat. */
const kotakRiwayat = z.strictObject({
  /** detik sejak awal sesi (awal kotak) */
  t_s: cacah,
  /** jumlah JENDELA per aktivitas di kotak ini */
  activities: z.strictObject({
    diam: cacah,
    jalan: cacah,
    lari: cacah,
    lompat: cacah,
    tidak_diketahui: cacah,
  }),
  /** jumlah HP berbeda yang mengirim minimal satu jendela */
  devices: cacah,
  steps: cacah,
  jumps: cacah,
  /** jumlah jendela tersimpan */
  msgs: cacah,
  bytes_raw: cacah,
  bytes_sent: cacah,
  /** rata-rata latensi yang ada (dibulatkan); null bila tidak ada */
  latency_ms_avg: cacah.nullable(),
});

/** Penanda tantangan pada grafik; waktu dalam detik sejak awal sesi. */
const penandaTantangan = z.strictObject({
  id: idPendek,
  kind: jenisTantangan,
  target: targetTantangan,
  start_s: cacah,
  end_s: cacah,
  status: z.enum(["berjalan", "selesai", "batal"]),
  /** hanya tantangan kolektif (semua_diam) yang punya nilai */
  success: z.boolean().nullable(),
});

/** Jawaban 200. `start`/`end` = waktu server (ms epoch); `end` = sekarang bila sesi masih aktif. */
export const skemaRiwayatJawaban = z.strictObject({
  session_id: idEntitas,
  status: z.enum(["aktif", "selesai"]),
  bucket_s: bucketS,
  start: waktu,
  end: waktu,
  buckets: z.array(kotakRiwayat).min(1).max(MAKS_KOTAK_RIWAYAT),
  challenges: z.array(penandaTantangan),
});

// ---------------------------------------------------------------------------
// Panel dosen: login dan pengelolaan sesi (tugas 3.3)
// ---------------------------------------------------------------------------

/** POST /api/dosen/login. Kata sandi dibandingkan dalam waktu tetap di server. */
export const skemaLoginDosen = z.strictObject({
  password: z.string().min(1).max(200),
});

/** POST /api/dosen/sesi — membuat sesi baru (hanya satu sesi aktif sekaligus). */
export const skemaBuatSesi = z.strictObject({
  title: teksTampil(80, "judul"),
});

/** POST /api/dosen/sesi/{id}/kunci-join — kunci atau buka join sesi (review 3.2, P4). */
export const skemaKunciJoin = z.strictObject({
  locked: z.boolean(),
});

/** Satu sesi seperti yang dilihat panel dosen (memuat kode join, jadi HANYA untuk dosen). */
export const skemaSesiDosen = z.strictObject({
  id: idEntitas,
  code: z.string().regex(POLA_KODE),
  title: teksTampil(80, "judul"),
  status: z.enum(["aktif", "selesai"]),
  created_at: waktu,
  ended_at: waktu.nullable(),
  /** true = join ditutup sementara oleh dosen (disimpan di memori server) */
  join_locked: z.boolean(),
});

export type InfoJawaban = z.infer<typeof skemaInfoJawaban>;
export type LoginDosen = z.infer<typeof skemaLoginDosen>;
export type BuatSesi = z.infer<typeof skemaBuatSesi>;
/**
 * POST /api/dosen/monitor-token (tugas 3.5): token MQTT hanya-baca untuk proyektor.
 * Proyektor CONNECT dengan username = clientId = monitor_id dan password = token, lalu hanya
 * boleh SUBSCRIBE `kelas/{session_id}/#`. Token di memori server, berlaku 8 jam.
 */
export const skemaMonitorTokenJawaban = z.strictObject({
  monitor_id: idEntitas,
  token: z.string().regex(/^[0-9a-f]{64}$/, "token harus 64 karakter hex"),
  session_id: idEntitas,
  mqtt_path: z.string().regex(/^\/(?!\/)[A-Za-z0-9/_-]*$/, "mqtt_path harus diawali satu /"),
  expires_at: waktu,
});

export type MonitorTokenJawaban = z.infer<typeof skemaMonitorTokenJawaban>;
export type KunciJoin = z.infer<typeof skemaKunciJoin>;
export type SesiDosen = z.infer<typeof skemaSesiDosen>;
export type JoinPermintaan = z.infer<typeof skemaJoinPermintaan>;
export type JoinJawaban = z.infer<typeof skemaJoinJawaban>;
export type TantanganPermintaan = z.infer<typeof skemaTantanganPermintaan>;
export type PerintahDosen = z.infer<typeof skemaPerintahDosen>;
export type PerintahJawaban = z.infer<typeof skemaPerintahJawaban>;
export type KeluarkanMassal = z.infer<typeof skemaKeluarkanMassal>;
export type GantiNama = z.infer<typeof skemaGantiNama>;
export type GantiNamaJawaban = z.infer<typeof skemaGantiNamaJawaban>;
export type KeluarkanMassalJawaban = z.infer<typeof skemaKeluarkanMassalJawaban>;
export type BuatVirtual = z.infer<typeof skemaBuatVirtual>;
export type BuatVirtualJawaban = z.infer<typeof skemaBuatVirtualJawaban>;
export type HapusVirtualJawaban = z.infer<typeof skemaHapusVirtualJawaban>;
export type RiwayatKueri = z.infer<typeof skemaRiwayatKueri>;
export type RiwayatJawaban = z.infer<typeof skemaRiwayatJawaban>;
export type DaftarPerangkatJawaban = z.infer<typeof skemaDaftarPerangkatJawaban>;
export type Platform = z.infer<typeof platform>;
