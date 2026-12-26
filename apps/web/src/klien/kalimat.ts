/** Kalimat untuk tiap keadaan koneksi (docs/rencana-5.3.md). */
import type { AlasanSelesai, KeadaanKoneksi } from "./klien-mqtt.js";

const KALIMAT: Record<KeadaanKoneksi | AlasanSelesai | "tab_lain", string> = {
  menyambung: "Menyambung…",
  terhubung: "Terhubung",
  terputus: "Koneksi terputus. Menyambung lagi…",
  dikeluarkan: "Kamu dikeluarkan dari sesi oleh dosen.",
  sesi_berakhir: "Sesi sudah berakhir.",
  tidak_berlaku: "Sesi ini tidak berlaku lagi: sudah selesai, atau kamu dikeluarkan.",
  rusak: "Aplikasi bermasalah. Muat ulang; bila tetap gagal, beri tahu dosen.",
  tab_lain: "Sudah dibuka di tab lain. Tutup tab itu, lalu muat ulang.",
};

export const kalimatStatus = (k: keyof typeof KALIMAT): string => KALIMAT[k];
