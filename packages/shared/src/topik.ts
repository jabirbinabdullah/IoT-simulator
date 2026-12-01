/**
 * Topik MQTT: pembentuk (builder) dan pengurai (parser).
 *
 * Pola topik: kelas/{sesi}/...
 * {sesi} dan {id} wajib cocok dengan POLA_ID, sehingga tidak mungkin berisi
 * wildcard MQTT (+ atau #) maupun pemisah (/). Ini penting untuk ACL:
 * perangkat tidak bisa "menyelundupkan" topik milik perangkat lain.
 */

/** ID sesi dan ID perangkat: 8–16 karakter huruf kecil atau angka. */
export const POLA_ID = /^[a-z0-9]{8,16}$/;

export function adalahIdValid(id: string): boolean {
  return POLA_ID.test(id);
}

function pastikanId(id: string, nama: string): void {
  if (!adalahIdValid(id)) {
    throw new Error(`${nama} tidak valid: harus 8–16 karakter [a-z0-9]`);
  }
}

/** Jenis topik per perangkat (HP / virtual). */
export const JENIS_TOPIK_PERANGKAT = ["telemetri", "status", "perintah"] as const;
export type JenisTopikPerangkat = (typeof JENIS_TOPIK_PERANGKAT)[number];

/** Jenis topik milik seluruh sesi. */
export const JENIS_TOPIK_SESI = ["siaran", "statistik", "metrik"] as const;
export type JenisTopikSesi = (typeof JENIS_TOPIK_SESI)[number];

export type JenisTopik = JenisTopikPerangkat | JenisTopikSesi;

/**
 * QoS dan retain tiap jenis topik (lihat arsitektur.md §8).
 * Telemetri boleh hilang sesekali (QoS 0); perintah dan siaran harus sampai (QoS 1).
 */
export const ATURAN_TOPIK: Readonly<Record<JenisTopik, { qos: 0 | 1; retain: boolean }>> = {
  telemetri: { qos: 0, retain: false },
  status: { qos: 1, retain: false },
  perintah: { qos: 1, retain: false },
  siaran: { qos: 1, retain: false },
  statistik: { qos: 0, retain: true },
  metrik: { qos: 0, retain: true },
};

/**
 * Jenis topik juga dicek saat program berjalan (review 2.9, C8). Tipe TypeScript saja tidak
 * cukup: bila server meneruskan string dari luar, "#" bisa menjadi topik wildcard.
 */
function pastikanJenis(jenis: string, daftar: readonly string[]): void {
  // nilai masukan sengaja tidak ditulis di pesan galat (bisa panjang/berbahaya di log)
  if (!daftar.includes(jenis)) throw new Error(`jenis topik tidak dikenal; harus salah satu: ${daftar.join(", ")}`);
}

/** kelas/{sesi}/perangkat/{id}/{jenis} */
export function topikPerangkat(sesi: string, id: string, jenis: JenisTopikPerangkat): string {
  pastikanId(sesi, "ID sesi");
  pastikanId(id, "ID perangkat");
  pastikanJenis(jenis, JENIS_TOPIK_PERANGKAT);
  return `kelas/${sesi}/perangkat/${id}/${jenis}`;
}

/** kelas/{sesi}/{jenis} */
export function topikSesi(sesi: string, jenis: JenisTopikSesi): string {
  pastikanId(sesi, "ID sesi");
  pastikanJenis(jenis, JENIS_TOPIK_SESI);
  return `kelas/${sesi}/${jenis}`;
}

/** Filter langganan semua topik satu sesi: kelas/{sesi}/# (untuk monitor/proyektor). */
export function filterSemuaTopikSesi(sesi: string): string {
  pastikanId(sesi, "ID sesi");
  return `kelas/${sesi}/#`;
}

export type TopikTerurai =
  | { jenis: JenisTopikPerangkat; sesi: string; perangkat: string }
  | { jenis: JenisTopikSesi; sesi: string };

/**
 * Mengurai nama topik konkret (tanpa wildcard).
 * Mengembalikan null bila topik tidak sesuai pola mana pun.
 */
export function uraiTopik(topik: string): TopikTerurai | null {
  const bagian = topik.split("/");

  if (bagian.length === 3) {
    const [awal, sesi, jenis] = bagian;
    if (awal !== "kelas" || !sesi || !adalahIdValid(sesi)) return null;
    if (!(JENIS_TOPIK_SESI as readonly string[]).includes(jenis ?? "")) return null;
    return { jenis: jenis as JenisTopikSesi, sesi };
  }

  if (bagian.length === 5) {
    const [awal, sesi, tengah, perangkat, jenis] = bagian;
    if (awal !== "kelas" || tengah !== "perangkat") return null;
    if (!sesi || !adalahIdValid(sesi) || !perangkat || !adalahIdValid(perangkat)) return null;
    if (!(JENIS_TOPIK_PERANGKAT as readonly string[]).includes(jenis ?? "")) return null;
    return { jenis: jenis as JenisTopikPerangkat, sesi, perangkat };
  }

  return null;
}
