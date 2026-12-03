/**
 * Aturan akses MQTT (B8, B9) sebagai fungsi MURNI, supaya mudah dites tanpa broker.
 * Broker (mqtt/broker.ts) hanya memanggil fungsi-fungsi ini.
 *
 * | Peran     | Boleh PUBLISH                               | Boleh SUBSCRIBE                                  |
 * |-----------|---------------------------------------------|--------------------------------------------------|
 * | perangkat | …/perangkat/{dirinya}/telemetri, …/status   | …/perangkat/{dirinya}/perintah, …/siaran, …/statistik |
 * | monitor   | (tidak ada)                                 | kelas/{sesinya}/#                                |
 * | server    | semua (tidak lewat hook; memakai aedes.publish langsung)                       |
 *
 * Semua pembandingan memakai string topik yang PERSIS (tanpa wildcard dari klien), dan jenis
 * topik diambil dari uraiTopik(), bukan dipotong sendiri.
 */
import {
  ATURAN_TOPIK,
  filterSemuaTopikSesi,
  topikPerangkat,
  topikSesi,
  UKURAN_MAKS_PAYLOAD,
  uraiTopik,
} from "@iot/shared";

export type KonteksKlien =
  | { peran: "perangkat"; sesiId: string; perangkatId: string; aktif: boolean }
  | { peran: "monitor"; sesiId: string; monitorId: string; aktif: boolean };

export type AlasanTolak =
  | "tidak_aktif"
  | "peran_tanpa_publish"
  | "topik_tidak_dikenal"
  | "bukan_topik_sendiri"
  | "jenis_tidak_boleh"
  | "retain"
  | "qos"
  | "ukuran"
  | "filter_tidak_boleh";

export type HasilCek = { ok: true } | { ok: false; alasan: AlasanTolak };

export interface PaketPublish {
  topic: string;
  retain: boolean;
  qos: number;
  payload: Buffer | string;
}

/** Panjang BYTE payload, tanpa mengubah Buffer menjadi teks (B9). */
export function panjangByte(payload: Buffer | string): number {
  return typeof payload === "string" ? Buffer.byteLength(payload, "utf8") : payload.length;
}

/** Bolehkah klien ini mem-publish paket ini? Juga dipakai untuk Last Will (B8). */
export function cekPublish(ktx: KonteksKlien, paket: PaketPublish): HasilCek {
  if (!ktx.aktif) return { ok: false, alasan: "tidak_aktif" };
  if (ktx.peran !== "perangkat") return { ok: false, alasan: "peran_tanpa_publish" };
  if (panjangByte(paket.payload) > UKURAN_MAKS_PAYLOAD) return { ok: false, alasan: "ukuran" };

  const t = uraiTopik(paket.topic);
  if (!t) return { ok: false, alasan: "topik_tidak_dikenal" };
  if (t.jenis !== "telemetri" && t.jenis !== "status") return { ok: false, alasan: "jenis_tidak_boleh" };
  // Bandingkan dengan topik yang DIBENTUK server dari identitas klien, bukan bagian-bagiannya saja.
  if (paket.topic !== topikPerangkat(ktx.sesiId, ktx.perangkatId, t.jenis)) {
    return { ok: false, alasan: "bukan_topik_sendiri" };
  }
  if (paket.retain) return { ok: false, alasan: "retain" };
  if (!Number.isInteger(paket.qos) || paket.qos < 0 || paket.qos > ATURAN_TOPIK[t.jenis].qos) {
    return { ok: false, alasan: "qos" };
  }
  return { ok: true };
}

export type HasilCekLangganan = { ok: true; qos: 0 | 1 } | { ok: false; alasan: AlasanTolak };

/**
 * Bolehkah klien berlangganan filter ini? Hanya string yang PERSIS sama dengan topik
 * miliknya; filter lain yang berisi + atau #, $SYS, atau sesi lain ditolak (B8).
 * QoS yang diberikan tidak lebih tinggi dari aturan topiknya; monitor selalu QoS 0 (D5).
 */
export function cekSubscribe(ktx: KonteksKlien, filter: string, qosDiminta: number): HasilCekLangganan {
  if (!ktx.aktif) return { ok: false, alasan: "tidak_aktif" };
  const qos = (maks: 0 | 1): 0 | 1 => (qosDiminta >= 1 ? maks : 0);

  if (ktx.peran === "monitor") {
    // D5 (3.7c, temuan S1 review ulang 3.6): monitor SELALU QoS 0. Dengan QoS 1, setiap pesan
    // status/perintah/siaran yang diteruskan dibalas PUBACK oleh monitor; saat ratusan HP sambung
    // ulang bersamaan, PUBACK itu menguras ember paket per koneksi (U3) dan proyektor terputus.
    // Proyektor tidak butuh jaminan kirim: angka baru datang tiap detik.
    return filter === filterSemuaTopikSesi(ktx.sesiId)
      ? { ok: true, qos: 0 }
      : { ok: false, alasan: "filter_tidak_boleh" };
  }

  const boleh: Array<[string, 0 | 1]> = [
    [topikPerangkat(ktx.sesiId, ktx.perangkatId, "perintah"), ATURAN_TOPIK.perintah.qos],
    [topikSesi(ktx.sesiId, "siaran"), ATURAN_TOPIK.siaran.qos],
    [topikSesi(ktx.sesiId, "statistik"), ATURAN_TOPIK.statistik.qos],
  ];
  const cocok = boleh.find(([topik]) => topik === filter);
  return cocok ? { ok: true, qos: qos(cocok[1]) } : { ok: false, alasan: "filter_tidak_boleh" };
}

/** Batas keepalive (detik). 0 = tanpa batas, sehingga Last Will tak pernah terkirim → ditolak. */
export const KEEPALIVE_MIN_S = 10;
export const KEEPALIVE_MAKS_S = 120;

export interface PaketConnect {
  clientId: string;
  username?: string | undefined;
  clean?: boolean | undefined;
  keepalive: number;
  will?: { topic: string; retain: boolean; qos: number; payload: Buffer | string } | null | undefined;
}

export type AlasanTolakConnect =
  | "bukan_clean_session"
  | "keepalive"
  | "client_id_beda"
  | "will_tidak_sah";

/**
 * Pemeriksaan bentuk CONNECT sebelum autentikasi (keputusan lead 3.5):
 *  - wajib clean session (tidak ada antrean pesan yang menumpuk di memori laptop);
 *  - keepalive 10–120 detik;
 *  - clientId = username, jadi koneksi ulang menggantikan yang lama (satu token, satu koneksi);
 *  - Last Will (bila ada) hanya ke …/perangkat/{clientId}/status, tanpa retain, QoS ≤ 1, ≤ 1 KB.
 *    Kecocokan {sesi} dicek lagi oleh cekPublish saat will benar-benar dikirim.
 */
export function cekConnect(p: PaketConnect): AlasanTolakConnect | null {
  if (p.clean !== true) return "bukan_clean_session";
  if (!Number.isInteger(p.keepalive) || p.keepalive < KEEPALIVE_MIN_S || p.keepalive > KEEPALIVE_MAKS_S) {
    return "keepalive";
  }
  if (typeof p.username !== "string" || p.clientId !== p.username) return "client_id_beda";
  if (p.will) {
    const t = uraiTopik(p.will.topic);
    if (
      !t ||
      t.jenis !== "status" ||
      t.perangkat !== p.clientId ||
      p.will.retain ||
      p.will.qos > ATURAN_TOPIK.status.qos ||
      panjangByte(p.will.payload) > UKURAN_MAKS_PAYLOAD
    ) {
      return "will_tidak_sah";
    }
  }
  return null;
}
