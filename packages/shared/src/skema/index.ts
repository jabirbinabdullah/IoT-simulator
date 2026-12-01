import type { JenisTopik } from "../topik.js";
import { skemaMetrik } from "./metrik.js";
import { skemaPerintah } from "./perintah.js";
import { skemaSiaran } from "./siaran.js";
import { skemaStatistik } from "./statistik.js";
import { skemaStatus } from "./status.js";
import { skemaTelemetri } from "./telemetri.js";

export * from "./umum.js";
export * from "./telemetri.js";
export * from "./status.js";
export * from "./perintah.js";
export * from "./siaran.js";
export * from "./statistik.js";
export * from "./metrik.js";
export * from "./rest.js";

/**
 * Skema untuk setiap jenis topik. Server memakai ini setelah uraiTopik():
 *   const t = uraiTopik(topik); SKEMA_PER_TOPIK[t.jenis].safeParse(JSON.parse(teks))
 * `jenis` WAJIB berasal dari uraiTopik(), bukan dipotong sendiri dari string topik.
 * Untuk jenis yang belum pasti, pakai skemaUntukJenis().
 */
export const SKEMA_PER_TOPIK = Object.freeze({
  telemetri: skemaTelemetri,
  status: skemaStatus,
  perintah: skemaPerintah,
  siaran: skemaSiaran,
  statistik: skemaStatistik,
  metrik: skemaMetrik,
} as const satisfies Record<JenisTopik, unknown>);

/**
 * Skema untuk jenis topik dari sumber yang belum tentu benar, atau undefined bila tidak dikenal.
 * Memakai Object.hasOwn, jadi "constructor" atau "__proto__" (warisan prototype) tidak
 * dianggap jenis topik (review 2.9, C9).
 */
export function skemaUntukJenis(jenis: string): (typeof SKEMA_PER_TOPIK)[JenisTopik] | undefined {
  return Object.hasOwn(SKEMA_PER_TOPIK, jenis) ? SKEMA_PER_TOPIK[jenis as JenisTopik] : undefined;
}
