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
 */
export const SKEMA_PER_TOPIK = {
  telemetri: skemaTelemetri,
  status: skemaStatus,
  perintah: skemaPerintah,
  siaran: skemaSiaran,
  statistik: skemaStatistik,
  metrik: skemaMetrik,
} as const satisfies Record<JenisTopik, unknown>;
