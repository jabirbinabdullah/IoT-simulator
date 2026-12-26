import { topikPerangkat, topikSesi } from "@iot/shared";
import { describe, expect, it } from "vitest";
import { uraiPesan } from "./pesan-masuk.js";

const SAYA = { sesiId: "s4n8w2p6", deviceId: "a8k2m9x0q1" };
const PERINTAH = topikPerangkat(SAYA.sesiId, SAYA.deviceId, "perintah");
const SIARAN = topikSesi(SAYA.sesiId, "siaran");
const bytes = (isi: unknown) => new TextEncoder().encode(typeof isi === "string" ? isi : JSON.stringify(isi));

const dikeluarkan = { v: 1, id: "c7f2k9", ts: 1_764_480_000_000, type: "dikeluarkan" };
const berakhir = { v: 1, ts: 1_764_480_000_000, type: "sesi_berakhir" };
const statistik = {
  v: 1,
  ts: 1_764_480_001_000,
  online: { hp: 1, virtual: 0 },
  activities: { diam: 1, jalan: 0, lari: 0, lompat: 0, tidak_diketahui: 0 },
  total_steps: 0,
  total_jumps: 0,
  challenge: null,
  leaderboard: [],
};

describe("uraiPesan", () => {
  it.each([
    ["perintah", PERINTAH, dikeluarkan],
    ["siaran", SIARAN, berakhir],
    ["statistik", topikSesi(SAYA.sesiId, "statistik"), statistik],
  ])("mengenali %s", (jenis, topik, pesan) => {
    expect(uraiPesan(topik, bytes(pesan), SAYA)).toEqual({ jenis, pesan });
  });

  it.each([
    ["pesan kosong (retained dihapus saat sesi berakhir)", SIARAN, ""],
    ["bukan JSON", SIARAN, "{"],
    ["skema salah", SIARAN, { ...berakhir, tambahan: 1 }],
    ["jenis tidak dikenal", PERINTAH, { ...dikeluarkan, type: "format_disk" }],
    ["perintah untuk HP lain", topikPerangkat(SAYA.sesiId, "perangkatlain", "perintah"), dikeluarkan],
    ["sesi lain", topikSesi("sesilain0", "siaran"), berakhir],
    ["siaran di topik perintah", PERINTAH, berakhir],
  ])("mengabaikan %s", (_nama, topik, isi) => {
    expect(uraiPesan(topik, bytes(isi), SAYA)).toBeNull();
  });
});
