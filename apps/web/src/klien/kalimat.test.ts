import { describe, expect, it } from "vitest";
import { kalimatStatus } from "./kalimat.js";

describe("kalimatStatus", () => {
  it.each([
    ["menyambung", "Menyambung…"],
    ["terhubung", "Terhubung"],
    ["terputus", "Koneksi terputus. Menyambung lagi…"],
    ["dikeluarkan", "Kamu dikeluarkan dari sesi oleh dosen."],
    ["sesi_berakhir", "Sesi sudah berakhir."],
    ["tidak_berlaku", "Sesi ini tidak berlaku lagi: sudah selesai, atau kamu dikeluarkan."],
    ["rusak", "Aplikasi bermasalah. Muat ulang; bila tetap gagal, beri tahu dosen."],
    ["tab_lain", "Sudah dibuka di tab lain. Tutup tab itu, lalu muat ulang."],
  ] as const)("%s", (keadaan, kalimat) => {
    expect(kalimatStatus(keadaan)).toBe(kalimat);
  });
});
