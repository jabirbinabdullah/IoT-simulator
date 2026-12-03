/**
 * Pemeriksa pesan dari perangkat (tugas 3.6), fungsi MURNI supaya mudah dites tanpa broker.
 *
 *   payload (Buffer, ≤ 1 KB sudah dicek ACL)
 *     ──► UTF-8 sah? ──► JSON.parse ──► zod (skemaUntukJenis) ──► B10: |ts − jam server| ≤ 1 hari
 *
 * Hasil gagal hanya berisi KODE alasan dan PATH field (mis. "steps"), tidak pernah nilai
 * masukan (B2), karena hasil ini dicatat di tabel peristiwa yang tampil di proyektor.
 */
import { skemaStatus, skemaTelemetri, type Status, type Telemetri } from "@iot/shared";

/** Selisih maksimum `ts` HP terhadap jam server (B10): ±1 hari. */
export const SELISIH_TS_MAKS_MS = 86_400_000;

/** Jenis topik yang boleh dikirim perangkat (B8). */
export type JenisMasuk = "telemetri" | "status";

export type AlasanTolakSkema = "json" | "skema" | "ts";

export type HasilPeriksa =
  | { ok: true; jenis: "telemetri"; pesan: Telemetri }
  | { ok: true; jenis: "status"; pesan: Status }
  | { ok: false; alasan: AlasanTolakSkema; path?: string };

const dekoderUtf8 = new TextDecoder("utf-8", { fatal: true });

/**
 * Path field yang aman dicatat: hanya nama field dari skema dan indeks angka. Dibatasi
 * panjang dan hurufnya, supaya tidak ada nilai masukan yang ikut tercatat.
 */
function pathAman(path: readonly PropertyKey[]): string | undefined {
  if (path.length === 0) return undefined;
  const teks = path.map((p) => String(p)).join(".");
  return /^[a-z0-9_.]{1,40}$/.test(teks) ? teks : undefined;
}

export function periksaPesan(jenis: JenisMasuk, payload: Buffer, kini: number): HasilPeriksa {
  let data: unknown;
  try {
    data = JSON.parse(dekoderUtf8.decode(payload));
  } catch {
    return { ok: false, alasan: "json" };
  }

  const hasil = jenis === "telemetri" ? skemaTelemetri.safeParse(data) : skemaStatus.safeParse(data);
  if (!hasil.success) {
    const path = pathAman(hasil.error.issues[0]?.path ?? []);
    return path === undefined ? { ok: false, alasan: "skema" } : { ok: false, alasan: "skema", path };
  }

  // B10: ts HP hanya untuk latensi, dan ditolak bila terlalu jauh dari jam server.
  const ts = (hasil.data as { ts?: number }).ts;
  if (ts !== undefined && Math.abs(ts - kini) > SELISIH_TS_MAKS_MS) {
    return { ok: false, alasan: "ts", path: "ts" };
  }

  return jenis === "telemetri"
    ? { ok: true, jenis, pesan: hasil.data as Telemetri }
    : { ok: true, jenis, pesan: hasil.data as Status };
}
