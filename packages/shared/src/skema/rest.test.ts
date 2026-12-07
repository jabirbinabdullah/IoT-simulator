import { describe, expect, it } from "vitest";
import * as indeks from "../index.js";
import {
  skemaInfoJawaban,
  skemaJoinJawaban,
  skemaBuatSesi,
  skemaJoinPermintaan,
  skemaGantiNama,
  skemaGantiNamaJawaban,
  skemaKeluarkanMassal,
  skemaKeluarkanMassalJawaban,
  MAKS_KELUARKAN_MASSAL,
  MAKS_VIRTUAL_AKTIF,
  skemaBuatVirtual,
  skemaBuatVirtualJawaban,
  skemaHapusVirtualJawaban,
  MAKS_KOTAK_RIWAYAT,
  PILIHAN_BUCKET,
  skemaRiwayatKueri,
  skemaRiwayatJawaban,
  skemaDaftarPerangkatJawaban,
  skemaKunciJoin,
  skemaLoginDosen,
  skemaSesiDosen,
  skemaPerintahDosen,
  skemaTantanganPermintaan,
} from "./rest.js";

const lolosJoin = (x: unknown) => skemaJoinPermintaan.safeParse(x).success;
const lolosJawaban = (x: unknown) => skemaJoinJawaban.safeParse(x).success;
const lolosTantangan = (x: unknown) => skemaTantanganPermintaan.safeParse(x).success;
const lolosPerintah = (x: unknown) => skemaPerintahDosen.safeParse(x).success;

const TOKEN = "0123456789abcdef".repeat(4); // 64 hex

/** Contoh dari docs/skema-pesan.md §7. */
const JOIN = { code: "K7P2QX", nickname: "Rina", platform: "android" };
const JAWABAN = {
  device_id: "a8k2m9x0q1",
  token: TOKEN,
  session_id: "s4n8w2p6",
  session_title: "IoT — Pertemuan 5",
  nickname: "Rina",
  server_time: 1764480000000,
  mqtt_path: "/mqtt",
};
const MULAI = { action: "mulai", kind: "lompat_n", target: 10, duration_s: 60 };
const BATAL = { action: "batal" };
const WARNA = { to: "semua", type: "warna", color: "#ff8800", duration_ms: 3000 };
const PESAN = { to: "a8k2m9x0q1", type: "pesan", text: "Coba lompat lebih tinggi!" };
const GETAR = { to: "semua", type: "getar", pattern: [200, 100, 200] };

describe("skema REST", () => {
  describe("POST /api/join (permintaan)", () => {
    it("menerima contoh dari dokumen", () => expect(lolosJoin(JOIN)).toBe(true));

    it("kode tidak peka huruf besar/kecil dan hasilnya dikapitalkan", () => {
      const hasil = skemaJoinPermintaan.parse({ ...JOIN, code: "k7p2qx" });
      expect(hasil.code).toBe("K7P2QX");
    });

    it("spasi di tepi kode dibuang", () => {
      const hasil = skemaJoinPermintaan.parse({ ...JOIN, code: "  k7p2qx \n" });
      expect(hasil.code).toBe("K7P2QX");
    });

    it("menolak huruf terlarang 0/O/1/I/L (besar maupun kecil)", () => {
      for (const c of ["0", "O", "1", "I", "L", "o", "i", "l"]) {
        expect(lolosJoin({ ...JOIN, code: `K7P2Q${c}` }), c).toBe(false);
      }
    });

    it("menolak kode yang panjangnya bukan 6", () => {
      expect(lolosJoin({ ...JOIN, code: "K7P2Q" })).toBe(false);
      expect(lolosJoin({ ...JOIN, code: "K7P2QXA" })).toBe(false);
      expect(lolosJoin({ ...JOIN, code: "" })).toBe(false);
    });

    it("menolak kode dengan spasi di tengah atau simbol", () => {
      expect(lolosJoin({ ...JOIN, code: "K7P 2QX" })).toBe(false);
      expect(lolosJoin({ ...JOIN, code: "K7P2Q-" })).toBe(false);
    });

    it("menolak huruf non-ASCII yang berubah jadi kode sah saat dikapitalkan", () => {
      expect(lolosJoin({ ...JOIN, code: "abcdﬀ" })).toBe(false); // ligatur ﬀ
      expect(lolosJoin({ ...JOIN, code: "ſabcde" })).toBe(false); // s panjang ſ
    });

    it("spasi di akhir kode tetap dibuang dan hasilnya kapital", () => {
      expect(skemaJoinPermintaan.parse({ ...JOIN, code: "k7p2qx " }).code).toBe("K7P2QX");
    });

    it("menolak string mentah lebih dari 16 karakter walau isinya spasi + kode", () => {
      const kode = " ".repeat(11) + "k7p2qx"; // 17 karakter
      expect(kode.length).toBe(17);
      expect(lolosJoin({ ...JOIN, code: kode })).toBe(false);
      expect(lolosJoin({ ...JOIN, code: " ".repeat(10) + "k7p2qx" })).toBe(true); // 16
    });

    it("menolak huruf terlarang O, 0, I, 1, L di tiap posisi", () => {
      for (const c of ["O", "0", "I", "1", "L"]) {
        expect(lolosJoin({ ...JOIN, code: `${c}7P2QX` }), c).toBe(false);
      }
    });

    it("menolak kode bukan string", () => {
      expect(lolosJoin({ ...JOIN, code: 123456 })).toBe(false);
      expect(lolosJoin({ ...JOIN, code: null })).toBe(false);
    });

    it("nickname 2 dan 20 karakter diterima, 1 dan 21 ditolak", () => {
      expect(lolosJoin({ ...JOIN, nickname: "Ri" })).toBe(true);
      expect(lolosJoin({ ...JOIN, nickname: "a".repeat(20) })).toBe(true);
      expect(lolosJoin({ ...JOIN, nickname: "R" })).toBe(false);
      expect(lolosJoin({ ...JOIN, nickname: "a".repeat(21) })).toBe(false);
      expect(lolosJoin({ ...JOIN, nickname: "" })).toBe(false);
    });

    it("menolak nickname dengan karakter tak sah atau bukan string", () => {
      expect(lolosJoin({ ...JOIN, nickname: "Rina<script>" })).toBe(false);
      expect(lolosJoin({ ...JOIN, nickname: " Rina" })).toBe(false);
      expect(lolosJoin({ ...JOIN, nickname: 42 })).toBe(false);
    });

    it("platform hanya android, ios, atau lainnya", () => {
      for (const p of ["android", "ios", "lainnya"]) {
        expect(lolosJoin({ ...JOIN, platform: p }), p).toBe(true);
      }
      for (const p of ["windows", "Android", "", null, 1]) {
        expect(lolosJoin({ ...JOIN, platform: p }), String(p)).toBe(false);
      }
    });

    it("menolak field asing", () => {
      expect(lolosJoin({ ...JOIN, nim: "123" })).toBe(false);
    });

    it("menolak field yang hilang", () => {
      for (const k of ["code", "nickname", "platform"] as const) {
        const salinan: Record<string, unknown> = { ...JOIN };
        delete salinan[k];
        expect(lolosJoin(salinan), k).toBe(false);
      }
    });

    it("menolak masukan yang bukan objek", () => {
      for (const x of [null, undefined, "K7P2QX", 1, []]) expect(lolosJoin(x)).toBe(false);
    });
  });

  describe("POST /api/join (jawaban)", () => {
    it("menerima contoh dari dokumen dengan token 64 hex", () => {
      expect(lolosJawaban(JAWABAN)).toBe(true);
    });

    it("menolak token yang bukan 64 hex", () => {
      expect(lolosJawaban({ ...JAWABAN, token: TOKEN.slice(1) })).toBe(false); // 63
      expect(lolosJawaban({ ...JAWABAN, token: TOKEN + "a" })).toBe(false); // 65
      expect(lolosJawaban({ ...JAWABAN, token: "g".repeat(64) })).toBe(false);
      expect(lolosJawaban({ ...JAWABAN, token: "<64 karakter hex>" })).toBe(false);
      expect(lolosJawaban({ ...JAWABAN, token: "" })).toBe(false);
    });

    it("menolak token berhuruf besar", () => {
      expect(lolosJawaban({ ...JAWABAN, token: TOKEN.toUpperCase() })).toBe(false);
    });

    it("device_id dan session_id harus 8-16 karakter [a-z0-9]", () => {
      for (const k of ["device_id", "session_id"]) {
        expect(lolosJawaban({ ...JAWABAN, [k]: "a".repeat(8) }), `${k} 8`).toBe(true);
        expect(lolosJawaban({ ...JAWABAN, [k]: "a".repeat(16) }), `${k} 16`).toBe(true);
        expect(lolosJawaban({ ...JAWABAN, [k]: "a".repeat(7) }), `${k} 7`).toBe(false);
        expect(lolosJawaban({ ...JAWABAN, [k]: "a".repeat(17) }), `${k} 17`).toBe(false);
        expect(lolosJawaban({ ...JAWABAN, [k]: "ABCDEFGH" }), `${k} besar`).toBe(false);
        expect(lolosJawaban({ ...JAWABAN, [k]: "abcd-efgh" }), `${k} simbol`).toBe(false);
        expect(lolosJawaban({ ...JAWABAN, [k]: "abcd+efg" }), `${k} plus`).toBe(false);
      }
    });

    it("mqtt_path harus diawali /", () => {
      expect(lolosJawaban({ ...JAWABAN, mqtt_path: "/mqtt" })).toBe(true);
      expect(lolosJawaban({ ...JAWABAN, mqtt_path: "mqtt" })).toBe(false);
      expect(lolosJawaban({ ...JAWABAN, mqtt_path: "" })).toBe(false);
      expect(lolosJawaban({ ...JAWABAN, mqtt_path: "ws://x/mqtt" })).toBe(false);
    });

    it("session_title kosong ditolak, 1 dan 80 karakter diterima, 81 ditolak", () => {
      expect(lolosJawaban({ ...JAWABAN, session_title: "" })).toBe(false);
      expect(lolosJawaban({ ...JAWABAN, session_title: "a" })).toBe(true);
      expect(lolosJawaban({ ...JAWABAN, session_title: "a".repeat(80) })).toBe(true);
      expect(lolosJawaban({ ...JAWABAN, session_title: "a".repeat(81) })).toBe(false);
    });

    it("session_title yang hanya spasi ditolak", () => {
      expect(lolosJawaban({ ...JAWABAN, session_title: "   " })).toBe(false);
    });

    it("session_title yang hanya zero-width space ditolak", () => {
      expect(lolosJawaban({ ...JAWABAN, session_title: "​" })).toBe(false);
    });

    it("session_title berisi karakter tersembunyi ditolak", () => {
      for (const t of ["a‮b", "a\nb", "a\tb", "a\u0000b"]) {
        expect(lolosJawaban({ ...JAWABAN, session_title: t }), JSON.stringify(t)).toBe(false);
      }
    });

    it("session_title dengan emoji tunggal dan huruf beraksen diterima", () => {
      expect(lolosJawaban({ ...JAWABAN, session_title: "Mantap 👍 Café" })).toBe(true);
    });

    it("server_time harus bilangan bulat tidak negatif", () => {
      expect(lolosJawaban({ ...JAWABAN, server_time: 0 })).toBe(true);
      expect(lolosJawaban({ ...JAWABAN, server_time: -1 })).toBe(false);
      expect(lolosJawaban({ ...JAWABAN, server_time: 1.5 })).toBe(false);
      expect(lolosJawaban({ ...JAWABAN, server_time: "1" })).toBe(false);
    });

    it("menolak field asing dan field hilang", () => {
      expect(lolosJawaban({ ...JAWABAN, extra: 1 })).toBe(false);
      for (const k of Object.keys(JAWABAN)) {
        const salinan: Record<string, unknown> = { ...JAWABAN };
        delete salinan[k];
        expect(lolosJawaban(salinan), k).toBe(false);
      }
    });
  });

  describe("POST /api/dosen/sesi/{id}/tantangan", () => {
    it("menerima kedua contoh dari dokumen", () => {
      expect(lolosTantangan(MULAI)).toBe(true);
      expect(lolosTantangan(BATAL)).toBe(true);
    });

    it("menerima semua jenis tantangan", () => {
      for (const kind of ["lompat_n", "langkah_n", "semua_diam"]) {
        expect(lolosTantangan({ ...MULAI, kind }), kind).toBe(true);
      }
    });

    it("target 1 dan 200 diterima, 0 dan 201 ditolak", () => {
      expect(lolosTantangan({ ...MULAI, target: 1 })).toBe(true);
      expect(lolosTantangan({ ...MULAI, target: 200 })).toBe(true);
      expect(lolosTantangan({ ...MULAI, target: 0 })).toBe(false);
      expect(lolosTantangan({ ...MULAI, target: 201 })).toBe(false);
      expect(lolosTantangan({ ...MULAI, target: -5 })).toBe(false);
    });

    it("duration_s 10 dan 600 diterima, 9 dan 601 ditolak", () => {
      expect(lolosTantangan({ ...MULAI, duration_s: 10 })).toBe(true);
      expect(lolosTantangan({ ...MULAI, duration_s: 600 })).toBe(true);
      expect(lolosTantangan({ ...MULAI, duration_s: 9 })).toBe(false);
      expect(lolosTantangan({ ...MULAI, duration_s: 601 })).toBe(false);
    });

    it("menolak bilangan pecahan, string, NaN, dan Infinity", () => {
      expect(lolosTantangan({ ...MULAI, target: 10.5 })).toBe(false);
      expect(lolosTantangan({ ...MULAI, duration_s: 60.5 })).toBe(false);
      expect(lolosTantangan({ ...MULAI, target: "10" })).toBe(false);
      expect(lolosTantangan({ ...MULAI, duration_s: "60" })).toBe(false);
      expect(lolosTantangan({ ...MULAI, target: Number.NaN })).toBe(false);
      expect(lolosTantangan({ ...MULAI, duration_s: Number.POSITIVE_INFINITY })).toBe(false);
    });

    it("semua_diam: target 30 dengan duration_s 60 lolos", () => {
      expect(lolosTantangan({ ...MULAI, kind: "semua_diam", target: 30, duration_s: 60 })).toBe(true);
    });

    it("semua_diam: target sama dengan duration_s lolos", () => {
      expect(lolosTantangan({ ...MULAI, kind: "semua_diam", target: 60, duration_s: 60 })).toBe(true);
    });

    it("semua_diam: target lebih besar dari duration_s ditolak di path target", () => {
      const hasil = skemaTantanganPermintaan.safeParse({
        ...MULAI,
        kind: "semua_diam",
        target: 61,
        duration_s: 60,
      });
      expect(hasil.success).toBe(false);
      expect(hasil.error?.issues.some((i) => i.path.length === 1 && i.path[0] === "target")).toBe(true);
    });

    it("lompat_n: target 200 dengan duration_s 10 tetap lolos", () => {
      expect(lolosTantangan({ ...MULAI, kind: "lompat_n", target: 200, duration_s: 10 })).toBe(true);
    });

    it("langkah_n: target melebihi duration_s tetap lolos", () => {
      expect(lolosTantangan({ ...MULAI, kind: "langkah_n", target: 200, duration_s: 10 })).toBe(true);
    });

    it("menolak kind yang tidak dikenal", () => {
      expect(lolosTantangan({ ...MULAI, kind: "terbang" })).toBe(false);
      expect(lolosTantangan({ ...MULAI, kind: "" })).toBe(false);
    });

    it("mulai menolak field yang hilang atau asing", () => {
      for (const k of ["kind", "target", "duration_s"]) {
        const salinan: Record<string, unknown> = { ...MULAI };
        delete salinan[k];
        expect(lolosTantangan(salinan), k).toBe(false);
      }
      expect(lolosTantangan({ ...MULAI, extra: 1 })).toBe(false);
    });

    it("batal dengan field tambahan ditolak", () => {
      expect(lolosTantangan({ ...BATAL, kind: "lompat_n" })).toBe(false);
      expect(lolosTantangan({ ...BATAL, target: 10 })).toBe(false);
      expect(lolosTantangan({ ...BATAL, extra: 1 })).toBe(false);
    });

    it("action tidak dikenal atau hilang ditolak", () => {
      expect(lolosTantangan({ ...MULAI, action: "jeda" })).toBe(false);
      expect(lolosTantangan({ kind: "lompat_n", target: 10, duration_s: 60 })).toBe(false);
      expect(lolosTantangan({})).toBe(false);
    });

    it("menolak masukan yang bukan objek", () => {
      for (const x of [null, undefined, "mulai", 1, []]) expect(lolosTantangan(x)).toBe(false);
    });
  });

  describe("POST /api/dosen/sesi/{id}/perintah", () => {
    it("menerima kedua contoh dari dokumen", () => {
      expect(lolosPerintah(WARNA)).toBe(true);
      expect(lolosPerintah(PESAN)).toBe(true);
    });

    it("menerima getar", () => expect(lolosPerintah(GETAR)).toBe(true));

    it("to = semua atau ID perangkat valid diterima", () => {
      expect(lolosPerintah({ ...PESAN, to: "semua" })).toBe(true);
      expect(lolosPerintah({ ...PESAN, to: "a".repeat(8) })).toBe(true);
      expect(lolosPerintah({ ...PESAN, to: "a".repeat(16) })).toBe(true);
    });

    it("menolak to = SEMUA (huruf besar) atau bentuk lain", () => {
      expect(lolosPerintah({ ...PESAN, to: "SEMUA" })).toBe(false);
      expect(lolosPerintah({ ...PESAN, to: "Semua" })).toBe(false);
      expect(lolosPerintah({ ...PESAN, to: "" })).toBe(false);
      expect(lolosPerintah({ ...PESAN, to: null })).toBe(false);
    });

    it("menolak ID perangkat terlalu pendek atau terlalu panjang", () => {
      expect(lolosPerintah({ ...PESAN, to: "a".repeat(7) })).toBe(false);
      expect(lolosPerintah({ ...PESAN, to: "a".repeat(17) })).toBe(false);
    });

    it("menolak to yang berisi karakter wildcard/pemisah topik (+, #, /)", () => {
      for (const to of ["+", "#", "a8k2m9x0+1", "a8k2m9x0#1", "a8k2m9/x01", "a8k2m9x0q1/#"]) {
        expect(lolosPerintah({ ...PESAN, to }), to).toBe(false);
      }
    });

    it("menolak field to yang hilang", () => {
      const { to: _to, ...tanpa } = PESAN;
      expect(lolosPerintah(tanpa)).toBe(false);
    });

    it("dikeluarkan dan tantangan_selesai ditolak (bukan lewat endpoint ini)", () => {
      expect(lolosPerintah({ to: "a8k2m9x0q1", type: "dikeluarkan" })).toBe(false);
      expect(
        lolosPerintah({ to: "semua", type: "tantangan_selesai", challenge_id: "h3m1x8", rank: 1 }),
      ).toBe(false);
    });

    it("type tidak dikenal atau hilang ditolak", () => {
      expect(lolosPerintah({ ...PESAN, type: "meledak" })).toBe(false);
      expect(lolosPerintah({ to: "semua" })).toBe(false);
    });

    it("menolak field asing pada semua jenis", () => {
      for (const p of [GETAR, WARNA, PESAN]) {
        expect(lolosPerintah({ ...p, extra: 1 }), p.type).toBe(false);
      }
    });

    it("menolak field milik pesan MQTT (v, id, ts)", () => {
      for (const p of [GETAR, WARNA, PESAN]) {
        expect(lolosPerintah({ ...p, v: 1 }), `${p.type} v`).toBe(false);
        expect(lolosPerintah({ ...p, id: "c7f2k9" }), `${p.type} id`).toBe(false);
        expect(lolosPerintah({ ...p, ts: 1764480000000 }), `${p.type} ts`).toBe(false);
      }
    });

    it("menolak field milik jenis lain", () => {
      expect(lolosPerintah({ ...GETAR, text: "halo" })).toBe(false);
      expect(lolosPerintah({ ...PESAN, pattern: [100] })).toBe(false);
    });

    describe("getar", () => {
      it("pattern 10 elemen diterima, 11 ditolak", () => {
        expect(lolosPerintah({ ...GETAR, pattern: Array(10).fill(100) })).toBe(true);
        expect(lolosPerintah({ ...GETAR, pattern: Array(11).fill(100) })).toBe(false);
      });

      it("elemen 0 dan 1000 diterima, -1 dan 1001 ditolak", () => {
        expect(lolosPerintah({ ...GETAR, pattern: [0] })).toBe(true);
        expect(lolosPerintah({ ...GETAR, pattern: [1000] })).toBe(true);
        expect(lolosPerintah({ ...GETAR, pattern: [-1] })).toBe(false);
        expect(lolosPerintah({ ...GETAR, pattern: [1001] })).toBe(false);
      });

      it("satu elemen diterima, array kosong dan tipe salah ditolak", () => {
        expect(lolosPerintah({ ...GETAR, pattern: [50] })).toBe(true);
        expect(lolosPerintah({ ...GETAR, pattern: [] })).toBe(false);
        expect(lolosPerintah({ ...GETAR, pattern: ["200"] })).toBe(false);
        expect(lolosPerintah({ ...GETAR, pattern: [1.5] })).toBe(false);
        expect(lolosPerintah({ ...GETAR, pattern: 200 })).toBe(false);
      });
    });

    describe("warna", () => {
      it("menerima warna hex huruf besar dan kecil", () => {
        expect(lolosPerintah({ ...WARNA, color: "#FF8800" })).toBe(true);
        expect(lolosPerintah({ ...WARNA, color: "#ff8800" })).toBe(true);
      });

      it("menolak warna salah bentuk", () => {
        for (const c of ["#ff880", "red", "ff8800", "#gg8800", "", null]) {
          expect(lolosPerintah({ ...WARNA, color: c }), String(c)).toBe(false);
        }
      });

      it("duration_ms 1 dan 10000 diterima, 0 dan 10001 ditolak", () => {
        expect(lolosPerintah({ ...WARNA, duration_ms: 1 })).toBe(true);
        expect(lolosPerintah({ ...WARNA, duration_ms: 10000 })).toBe(true);
        expect(lolosPerintah({ ...WARNA, duration_ms: 0 })).toBe(false);
        expect(lolosPerintah({ ...WARNA, duration_ms: 10001 })).toBe(false);
      });

      it("duration_ms bertipe salah ditolak", () => {
        expect(lolosPerintah({ ...WARNA, duration_ms: "3000" })).toBe(false);
        expect(lolosPerintah({ ...WARNA, duration_ms: 1.5 })).toBe(false);
        expect(lolosPerintah({ ...WARNA, duration_ms: Number.NaN })).toBe(false);
      });
    });

    describe("pesan", () => {
      it("text 1 dan 120 karakter diterima, kosong dan 121 ditolak", () => {
        expect(lolosPerintah({ ...PESAN, text: "a" })).toBe(true);
        expect(lolosPerintah({ ...PESAN, text: "a".repeat(120) })).toBe(true);
        expect(lolosPerintah({ ...PESAN, text: "" })).toBe(false);
        expect(lolosPerintah({ ...PESAN, text: "a".repeat(121) })).toBe(false);
      });

      it("text yang hanya spasi atau bertipe salah ditolak", () => {
        expect(lolosPerintah({ ...PESAN, text: "   " })).toBe(false);
        expect(lolosPerintah({ ...PESAN, text: 123 })).toBe(false);
        expect(lolosPerintah({ ...PESAN, text: null })).toBe(false);
      });
    });

    it("perintah dosen menolak teks tersembunyi dan menerima emoji tunggal", () => {
      for (const t of ["​", "a‮b", "a\nb", "a\tb", "a\u0000b"]) {
        expect(lolosPerintah({ ...PESAN, text: t }), JSON.stringify(t)).toBe(false);
      }
      expect(lolosPerintah({ ...PESAN, text: "Mantap 👍" })).toBe(true);
    });

    it("menolak masukan yang bukan objek", () => {
      for (const x of [null, undefined, "pesan", 1, []]) expect(lolosPerintah(x)).toBe(false);
    });
  });

  describe("ekspor dari indeks paket", () => {
    it("skema REST bisa diimpor dari packages/shared/src/index.ts", () => {
      expect(indeks.skemaJoinPermintaan).toBe(skemaJoinPermintaan);
      expect(indeks.skemaJoinJawaban).toBe(skemaJoinJawaban);
      expect(indeks.skemaTantanganPermintaan).toBe(skemaTantanganPermintaan);
      expect(indeks.skemaPerintahDosen).toBe(skemaPerintahDosen);
    });
  });
});

describe("mqtt_path (review 2.9)", () => {
  const path = (p: string) => lolosJawaban({ ...JAWABAN, mqtt_path: p });

  it.each(["//evil/mqtt", "//3232235777/mqtt", "/\\evil", "//", "mqtt", "http://evil/x", "/a b", "/a?x=1"])(
    "menolak mqtt_path %j",
    (p) => expect(path(p)).toBe(false),
  );

  it.each(["/mqtt", "/a/b", "/"])("menerima mqtt_path %j", (p) => expect(path(p)).toBe(true));
});

describe("teks pesan dosen dan judul sesi (review 2.9)", () => {
  const pesan = (text: string) => lolosPerintah({ ...PESAN, text });
  const judul = (session_title: string) => lolosJawaban({ ...JAWABAN, session_title });
  const kedua: [string, (s: string) => boolean][] = [
    ["perintah dosen tipe pesan", pesan],
    ["session_title", judul],
  ];

  describe.each(kedua)("%s", (_nama, cek) => {
    it("menerima teks biasa, aksen, dan emoji", () => {
      for (const s of ["Pertemuan 5 — IoT", "José", "👍", "e\u0301\u0302\u0303"]) expect(cek(s)).toBe(true);
    });
    it("menolak tumpukan tanda aksen (Zalgo)", () => {
      expect(cek("a" + "\u0336".repeat(10))).toBe(false);
    });
    it("menolak karakter tersembunyi baru dan huruf kosong", () => {
      for (const s of ["a\u2028b", "a\u2029b", "a\udc00", "\u3164\u3164", "\u2800", "\uFFA0"]) {
        expect(cek(s)).toBe(false);
      }
    });
    it("menolak teks hanya spasi", () => expect(cek("   ")).toBe(false));
  });

  it("session_title maksimal 80 dan string 1 MB ditolak dengan cepat", () => {
    expect(judul("a".repeat(80))).toBe(true);
    expect(judul("a".repeat(81))).toBe(false);
    const t0 = performance.now();
    expect(judul("a".repeat(1_000_000))).toBe(false);
    expect(performance.now() - t0).toBeLessThan(1000);
  });
  it("pesan dosen maksimal 120 karakter", () => {
    expect(pesan("a".repeat(120))).toBe(true);
    expect(pesan("a".repeat(121))).toBe(false);
  });
});

describe("skemaInfoJawaban (GET /api/info)", () => {
  const lolosInfo = (x: unknown) => skemaInfoJawaban.safeParse(x).success;
  const INFO = {
    session_title: "IoT - Pertemuan 5",
    public_url: "https://abc.trycloudflare.com",
    server_time: 1764480000000,
  };

  it("menerima jawaban valid", () => expect(lolosInfo(INFO)).toBe(true));
  it("menerima session_title null (belum ada sesi)", () =>
    expect(lolosInfo({ ...INFO, session_title: null })).toBe(true));
  it("menerima public_url null (belum diatur)", () =>
    expect(lolosInfo({ ...INFO, public_url: null })).toBe(true));
  it("menerima public_url http", () =>
    expect(lolosInfo({ ...INFO, public_url: "http://192.168.1.5:3000" })).toBe(true));
  it("menolak public_url non-http", () => {
    for (const u of ["javascript:alert(1)", "ftp://x.com", "data:text/html,hi", "file:///etc/passwd"]) {
      expect(lolosInfo({ ...INFO, public_url: u })).toBe(false);
    }
  });
  it("menolak public_url yang bukan URL", () =>
    expect(lolosInfo({ ...INFO, public_url: "bukan url" })).toBe(false));
  it("menolak field tambahan (mis. kode join bocor)", () => {
    expect(lolosInfo({ ...INFO, join_code: "K7P2QX" })).toBe(false);
    expect(lolosInfo({ ...INFO, session_id: "s4n8w2p6" })).toBe(false);
  });
  it("menolak field yang hilang", () => {
    const { server_time: _s, ...tanpaWaktu } = INFO;
    expect(lolosInfo(tanpaWaktu)).toBe(false);
    expect(lolosInfo({})).toBe(false);
  });
  it("menolak server_time negatif, pecahan, atau teks", () => {
    expect(lolosInfo({ ...INFO, server_time: -1 })).toBe(false);
    expect(lolosInfo({ ...INFO, server_time: 1.5 })).toBe(false);
    expect(lolosInfo({ ...INFO, server_time: "123" })).toBe(false);
  });
  it("menolak session_title kosong atau terlalu panjang", () => {
    expect(lolosInfo({ ...INFO, session_title: "" })).toBe(false);
    expect(lolosInfo({ ...INFO, session_title: "a".repeat(81) })).toBe(false);
  });
});

describe("skema panel dosen (tugas 3.3)", () => {
  const SESI = {
    id: "s4n8w2p6",
    code: "K7P2QX",
    title: "IoT - Pertemuan 5",
    status: "aktif",
    created_at: 1764480000000,
    ended_at: null,
    join_locked: false,
  };
  const ok = (skema: { safeParse: (x: unknown) => { success: boolean } }, x: unknown) =>
    skema.safeParse(x).success;

  it("skemaLoginDosen menerima kata sandi 1 sampai 200 karakter", () => {
    expect(ok(skemaLoginDosen, { password: "a" })).toBe(true);
    expect(ok(skemaLoginDosen, { password: "x".repeat(200) })).toBe(true);
  });

  it("skemaLoginDosen menolak kosong, terlalu panjang, bukan teks, hilang, atau ada field lain", () => {
    expect(ok(skemaLoginDosen, { password: "" })).toBe(false);
    expect(ok(skemaLoginDosen, { password: "x".repeat(201) })).toBe(false);
    expect(ok(skemaLoginDosen, { password: 123 })).toBe(false);
    expect(ok(skemaLoginDosen, {})).toBe(false);
    expect(ok(skemaLoginDosen, { password: "abc", extra: 1 })).toBe(false);
    expect(ok(skemaLoginDosen, null)).toBe(false);
  });

  it("skemaBuatSesi menerima judul biasa dan menolak judul kosong, spasi saja, terlalu panjang, atau tersembunyi", () => {
    expect(ok(skemaBuatSesi, { title: "Pertemuan 5" })).toBe(true);
    expect(ok(skemaBuatSesi, { title: "x".repeat(80) })).toBe(true);
    expect(ok(skemaBuatSesi, { title: "" })).toBe(false);
    expect(ok(skemaBuatSesi, { title: "    " })).toBe(false);
    expect(ok(skemaBuatSesi, { title: "x".repeat(81) })).toBe(false);
    expect(ok(skemaBuatSesi, { title: "a\nb" })).toBe(false);
    expect(ok(skemaBuatSesi, { title: "a​b" })).toBe(false);
  });

  it("skemaBuatSesi menolak field hilang atau berlebih", () => {
    expect(ok(skemaBuatSesi, {})).toBe(false);
    expect(ok(skemaBuatSesi, { title: "ok", status: "selesai" })).toBe(false);
  });

  it("skemaKunciJoin hanya menerima locked berupa boolean", () => {
    expect(ok(skemaKunciJoin, { locked: true })).toBe(true);
    expect(ok(skemaKunciJoin, { locked: false })).toBe(true);
    expect(ok(skemaKunciJoin, {})).toBe(false);
    expect(ok(skemaKunciJoin, { locked: "true" })).toBe(false);
    expect(ok(skemaKunciJoin, { locked: 1 })).toBe(false);
    expect(ok(skemaKunciJoin, { locked: true, lain: 1 })).toBe(false);
  });

  it("skemaSesiDosen menerima sesi aktif dan sesi selesai", () => {
    expect(ok(skemaSesiDosen, SESI)).toBe(true);
    expect(ok(skemaSesiDosen, { ...SESI, status: "selesai", ended_at: 1764480060000, join_locked: true })).toBe(true);
  });

  it("skemaSesiDosen menolak id, kode, status, waktu, atau field yang salah", () => {
    expect(ok(skemaSesiDosen, { ...SESI, id: "BAD" })).toBe(false);
    expect(ok(skemaSesiDosen, { ...SESI, code: "K7P2Q" })).toBe(false); // 5 karakter
    expect(ok(skemaSesiDosen, { ...SESI, code: "K7P2QO" })).toBe(false); // O di luar alfabet
    expect(ok(skemaSesiDosen, { ...SESI, code: "k7p2qx" })).toBe(false); // huruf kecil
    expect(ok(skemaSesiDosen, { ...SESI, status: "dihapus" })).toBe(false);
    expect(ok(skemaSesiDosen, { ...SESI, created_at: -1 })).toBe(false);
    expect(ok(skemaSesiDosen, { ...SESI, created_at: 1.5 })).toBe(false);
    expect(ok(skemaSesiDosen, { ...SESI, ended_at: undefined })).toBe(false);
    expect(ok(skemaSesiDosen, { ...SESI, join_locked: "ya" })).toBe(false);
    expect(ok(skemaSesiDosen, { ...SESI, rahasia: 1 })).toBe(false);
    const { join_locked: _hapus, ...tanpaKunci } = SESI;
    expect(ok(skemaSesiDosen, tanpaKunci)).toBe(false);
  });
});

describe("skema keluarkan massal (3.8d)", () => {
  const lolos = (x: unknown) => skemaKeluarkanMassal.safeParse(x).success;
  const idKe = (n: number) => `perang${String(n).padStart(3, "0")}`;
  const daftar = (n: number) => Array.from({ length: n }, (_, i) => idKe(i));

  it("batas atas ialah 100 ID", () => {
    expect(MAKS_KELUARKAN_MASSAL).toBe(100);
  });

  it("menerima 1 ID dan tepat 100 ID", () => {
    expect(lolos({ device_ids: ["perang01"] })).toBe(true);
    expect(lolos({ device_ids: daftar(100) })).toBe(true);
  });

  it("menolak daftar kosong dan 101 ID", () => {
    expect(lolos({ device_ids: [] })).toBe(false);
    expect(lolos({ device_ids: daftar(101) })).toBe(false);
  });

  it("menolak ID yang tidak sah: huruf besar, terlalu pendek/panjang, simbol, bukan teks", () => {
    for (const id of ["PERANG01", "ab", "x".repeat(17), "perang-01", "perang 01", "", 123, null]) {
      expect(lolos({ device_ids: [id] }), String(id)).toBe(false);
    }
    // satu ID rusak di antara ID sah menolak seluruh daftar
    expect(lolos({ device_ids: ["perang01", "ab"] })).toBe(false);
  });

  it("menolak field tambahan, field hilang, dan masukan yang bukan objek", () => {
    expect(lolos({ device_ids: ["perang01"], extra: 1 })).toBe(false);
    expect(lolos({})).toBe(false);
    expect(lolos({ device_ids: "perang01" })).toBe(false);
    for (const x of [null, undefined, "x", 1, []]) expect(lolos(x)).toBe(false);
  });

  it("jawaban: removed dan skipped bilangan bulat >= 0, tanpa field lain", () => {
    const ok = (x: unknown) => skemaKeluarkanMassalJawaban.safeParse(x).success;
    expect(ok({ removed: 0, skipped: 0 })).toBe(true);
    expect(ok({ removed: 3, skipped: 2 })).toBe(true);
    expect(ok({ removed: -1, skipped: 0 })).toBe(false);
    expect(ok({ removed: 1.5, skipped: 0 })).toBe(false);
    expect(ok({ removed: 1 })).toBe(false);
    expect(ok({ removed: 1, skipped: 0, x: 1 })).toBe(false);
  });
});

describe("skema ganti nama (3.8d, K12)", () => {
  const lolos = (x: unknown) => skemaGantiNama.safeParse(x).success;

  it("menerima nama panggilan yang sah", () => {
    expect(lolos({ nickname: "Budi" })).toBe(true);
    expect(lolos({ nickname: "Ab" })).toBe(true);
    expect(lolos({ nickname: "a".repeat(20) })).toBe(true);
  });

  it("menolak nama terlalu pendek, terlalu panjang, kosong, atau hanya angka", () => {
    for (const n of ["A", "", "   ", "a".repeat(21), "a".repeat(5000), "12345678"]) {
      expect(lolos({ nickname: n }), String(n).slice(0, 10)).toBe(false);
    }
  });

  it("menolak nama dengan karakter kendali atau tersembunyi", () => {
    for (const n of ["Bu\ndi", "Bu\u0000di", "Bu‮di", "Bu​di"]) {
      expect(lolos({ nickname: n }), JSON.stringify(n)).toBe(false);
    }
  });

  it("menolak nickname bukan teks, field hilang, field tambahan, atau bukan objek", () => {
    expect(lolos({ nickname: 123 })).toBe(false);
    expect(lolos({ nickname: null })).toBe(false);
    expect(lolos({})).toBe(false);
    expect(lolos({ nickname: "Budi", extra: 1 })).toBe(false);
    for (const x of [null, undefined, "Budi", 1, []]) expect(lolos(x)).toBe(false);
  });

  it("menormalkan NFKC: lebar penuh menjadi biasa", () => {
    const h = skemaGantiNama.safeParse({ nickname: "Ｂｕｄｉ" });
    expect(h.success && h.data.nickname).toBe("Budi");
  });

  it("jawaban: device_id sah dan nickname sah, tanpa field lain", () => {
    const ok = (x: unknown) => skemaGantiNamaJawaban.safeParse(x).success;
    expect(ok({ device_id: "perang01", nickname: "Budi" })).toBe(true);
    expect(ok({ device_id: "PERANG01", nickname: "Budi" })).toBe(false);
    expect(ok({ device_id: "perang01" })).toBe(false);
    expect(ok({ device_id: "perang01", nickname: "B" })).toBe(false);
    expect(ok({ device_id: "perang01", nickname: "Budi", x: 1 })).toBe(false);
  });
});

describe("skema perangkat virtual (3.9a)", () => {
  const lolosBuat = (x: unknown) => skemaBuatVirtual.safeParse(x).success;

  it("batas aktif 1000 diekspor dari indeks paket", () => {
    expect(MAKS_VIRTUAL_AKTIF).toBe(1000);
    expect(indeks.MAKS_VIRTUAL_AKTIF).toBe(1000);
  });

  it("count 1 sampai 1000 diterima, termasuk kedua batasnya", () => {
    expect(lolosBuat({ count: 1 })).toBe(true);
    expect(lolosBuat({ count: 500 })).toBe(true);
    expect(lolosBuat({ count: 1000 })).toBe(true);
  });

  it("count 0, negatif, dan 1001 ditolak", () => {
    expect(lolosBuat({ count: 0 })).toBe(false);
    expect(lolosBuat({ count: -1 })).toBe(false);
    expect(lolosBuat({ count: 1001 })).toBe(false);
  });

  it("count pecahan, NaN, Infinity, string, null, dan boolean ditolak", () => {
    for (const c of [1.5, NaN, Infinity, -Infinity, "5", null, true, undefined, [5], {}]) {
      expect(lolosBuat({ count: c }), String(c)).toBe(false);
    }
  });

  it("badan tanpa count, kosong, atau bukan objek ditolak", () => {
    for (const b of [{}, null, undefined, 5, "5", [], [{ count: 5 }]]) {
      expect(lolosBuat(b), String(b)).toBe(false);
    }
  });

  it("field tambahan ditolak (strict)", () => {
    expect(lolosBuat({ count: 5, extra: 1 })).toBe(false);
    expect(lolosBuat({ count: 5, nickname: "x" })).toBe(false);
  });

  it("jawaban buat: created minimal 1, total minimal 0, bulat, tanpa field lain", () => {
    const ok = (x: unknown) => skemaBuatVirtualJawaban.safeParse(x).success;
    expect(ok({ created: 1, total: 1 })).toBe(true);
    expect(ok({ created: 1000, total: 1000 })).toBe(true);
    expect(ok({ created: 0, total: 0 })).toBe(false);
    expect(ok({ created: 1, total: -1 })).toBe(false);
    expect(ok({ created: 1.5, total: 2 })).toBe(false);
    expect(ok({ created: 1 })).toBe(false);
    expect(ok({ created: 1, total: 1, x: 1 })).toBe(false);
  });

  it("jawaban hapus: removed 0 atau lebih, bulat, tanpa field lain", () => {
    const ok = (x: unknown) => skemaHapusVirtualJawaban.safeParse(x).success;
    expect(ok({ removed: 0 })).toBe(true);
    expect(ok({ removed: 1000 })).toBe(true);
    expect(ok({ removed: -1 })).toBe(false);
    expect(ok({ removed: 0.5 })).toBe(false);
    expect(ok({})).toBe(false);
    expect(ok({ removed: 1, x: 1 })).toBe(false);
  });
});

describe("skema riwayat (3.9c, P5)", () => {
  const kueri = (x: unknown) => skemaRiwayatKueri.safeParse(x);

  it("konstanta: pilihan kotak 10/30/60/300 detik, paling banyak 1000 kotak", () => {
    expect(PILIHAN_BUCKET).toEqual([10, 30, 60, 300]);
    expect(MAKS_KOTAK_RIWAYAT).toBe(1000);
  });

  it("kueri: tanpa bucket_s → bawaan 60", () => {
    const h = kueri({});
    expect(h.success).toBe(true);
    expect(h.data).toEqual({ bucket_s: 60 });
  });

  it("kueri: string pilihan yang sah diubah menjadi angka", () => {
    for (const b of ["10", "30", "60", "300"]) {
      const h = kueri({ bucket_s: b });
      expect(h.success, b).toBe(true);
      expect(h.data).toEqual({ bucket_s: Number(b) });
    }
  });

  it("kueri: nilai lain ditolak (termasuk angka mentah, spasi, desimal, larik ganda)", () => {
    for (const b of ["", "0", "15", "60.0", " 60", "060", "1e1", "abc", "-60", 60, ["60", "10"], null]) {
      expect(kueri({ bucket_s: b }).success, JSON.stringify(b)).toBe(false);
    }
  });

  it("kueri: parameter tambahan ditolak (strict)", () => {
    expect(kueri({ bucket_s: "60", dari: "0" }).success).toBe(false);
  });

  const kotak = (lebih: Record<string, unknown> = {}) => ({
    t_s: 0,
    activities: { diam: 1, jalan: 2, lari: 0, lompat: 0, tidak_diketahui: 0 },
    devices: 2,
    steps: 10,
    jumps: 0,
    msgs: 3,
    bytes_raw: 9000,
    bytes_sent: 400,
    latency_ms_avg: 80,
    ...lebih,
  });
  const jawaban = (lebih: Record<string, unknown> = {}) => ({
    session_id: "sesi12345678",
    status: "aktif",
    bucket_s: 60,
    start: 1_765_000_000_000,
    end: 1_765_000_060_000,
    buckets: [kotak()],
    challenges: [
      { id: "tant1234", kind: "lompat_n", target: 10, start_s: 5, end_s: 35, status: "selesai", success: null },
      { id: "tant5678", kind: "semua_diam", target: 10, start_s: 40, end_s: 50, status: "batal", success: false },
    ],
    ...lebih,
  });
  const ok = (x: unknown) => skemaRiwayatJawaban.safeParse(x).success;

  it("jawaban yang lengkap lolos; latensi boleh null; tantangan boleh kosong", () => {
    expect(ok(jawaban())).toBe(true);
    expect(ok(jawaban({ buckets: [kotak({ latency_ms_avg: null })] }))).toBe(true);
    expect(ok(jawaban({ challenges: [], status: "selesai" }))).toBe(true);
  });

  it("jawaban: minimal 1 kotak, paling banyak MAKS_KOTAK_RIWAYAT", () => {
    expect(ok(jawaban({ buckets: [] }))).toBe(false);
    const banyak = (n: number) => Array.from({ length: n }, (_, i) => kotak({ t_s: i * 60 }));
    expect(ok(jawaban({ buckets: banyak(MAKS_KOTAK_RIWAYAT) }))).toBe(true);
    expect(ok(jawaban({ buckets: banyak(MAKS_KOTAK_RIWAYAT + 1) }))).toBe(false);
  });

  it("jawaban: bucket_s hanya pilihan yang sah", () => {
    expect(ok(jawaban({ bucket_s: 300 }))).toBe(true);
    expect(ok(jawaban({ bucket_s: 15 }))).toBe(false);
  });

  it("jawaban: angka negatif / pecahan / field tambahan ditolak", () => {
    expect(ok(jawaban({ buckets: [kotak({ steps: -1 })] }))).toBe(false);
    expect(ok(jawaban({ buckets: [kotak({ latency_ms_avg: 1.5 })] }))).toBe(false);
    expect(ok(jawaban({ buckets: [kotak({ nickname: "Budi" })] }))).toBe(false);
    expect(ok(jawaban({ extra: 1 }))).toBe(false);
    expect(ok(jawaban({ buckets: [kotak({ activities: { diam: 1 } })] }))).toBe(false);
  });

  it("jawaban: penanda tantangan tanpa field tambahan, status hanya berjalan/selesai/batal", () => {
    const t = { id: "tant1234", kind: "lompat_n", target: 10, start_s: 0, end_s: 30, status: "berjalan", success: true };
    expect(ok(jawaban({ challenges: [t] }))).toBe(true);
    expect(ok(jawaban({ challenges: [{ ...t, status: "x" }] }))).toBe(false);
    expect(ok(jawaban({ challenges: [{ ...t, start_s: -1 }] }))).toBe(false);
    expect(ok(jawaban({ challenges: [{ ...t, peserta: [] }] }))).toBe(false);
  });

  it("diekspor lewat indeks paket", () => {
    expect(indeks.skemaRiwayatJawaban).toBe(skemaRiwayatJawaban);
    expect(indeks.skemaRiwayatKueri).toBe(skemaRiwayatKueri);
  });
});

describe("GET /api/dosen/sesi/{id}/perangkat (tugas 3.9e)", () => {
  const ok = (x: unknown) => skemaDaftarPerangkatJawaban.safeParse(x).success;
  const perangkat = (o: Record<string, unknown> = {}) => ({
    device_id: "hp000001",
    nickname: "Rina",
    kind: "hp",
    platform: "android",
    status: "online",
    joined_at: 1,
    last_seen: null,
    removed_at: null,
    activity: "jalan",
    steps: 1,
    jumps: 0,
    loss_pct: 12.5,
    latency_ms: 80,
    ...o,
  });
  const jawaban = (o: Record<string, unknown> = {}) => ({
    session_id: "sesi0001",
    status: "aktif",
    counts: { hp: 1, hp_online: 1, hp_removed: 0, virtual: 0, virtual_online: 0 },
    devices: [perangkat()],
    ...o,
  });

  it("menerima jawaban sah, termasuk virtual (platform sim) dan angka null", () => {
    expect(ok(jawaban())).toBe(true);
    expect(ok(jawaban({ devices: [] }))).toBe(true);
    const nol = { activity: null, steps: null, jumps: null, loss_pct: null, latency_ms: null };
    expect(ok(jawaban({ devices: [perangkat({ kind: "virtual", platform: "sim", nickname: "sim-0001", ...nol })] }))).toBe(true);
    expect(ok(jawaban({ devices: [perangkat({ status: "latar", removed_at: 5 })] }))).toBe(true);
  });

  it("menolak kolom rahasia/pribadi dan field tambahan", () => {
    expect(ok(jawaban({ devices: [perangkat({ token_hash: "x" })] }))).toBe(false);
    expect(ok(jawaban({ devices: [perangkat({ battery: 0.8 })] }))).toBe(false);
    expect(ok(jawaban({ devices: [perangkat({ nama_kerangka: "rina" })] }))).toBe(false);
    expect(ok(jawaban({ extra: 1 }))).toBe(false);
    expect(ok(jawaban({ counts: { hp: 1 } }))).toBe(false);
  });

  it("menolak nilai di luar batas", () => {
    expect(ok(jawaban({ devices: [perangkat({ loss_pct: 100.1 })] }))).toBe(false);
    expect(ok(jawaban({ devices: [perangkat({ loss_pct: -1 })] }))).toBe(false);
    expect(ok(jawaban({ devices: [perangkat({ latency_ms: 1.5 })] }))).toBe(false);
    expect(ok(jawaban({ devices: [perangkat({ kind: "tablet" })] }))).toBe(false);
    expect(ok(jawaban({ devices: [perangkat({ status: "mati" })] }))).toBe(false);
    expect(ok(jawaban({ devices: [perangkat({ activity: "terbang" })] }))).toBe(false);
    expect(ok(jawaban({ status: "x" }))).toBe(false);
  });

  it("menolak ID/nama rusak, hitungan negatif, dan bidang wajib yang hilang", () => {
    expect(ok(jawaban({ devices: [perangkat({ device_id: "../x" })] }))).toBe(false);
    expect(ok(jawaban({ devices: [perangkat({ nickname: "" })] }))).toBe(false);
    expect(ok(jawaban({ session_id: "BUKAN ID" }))).toBe(false);
    expect(ok(jawaban({ counts: { hp: -1, hp_online: 0, hp_removed: 0, virtual: 0, virtual_online: 0 } }))).toBe(false);
    expect(ok(jawaban({ devices: [perangkat({ steps: -1 })] }))).toBe(false);
    expect(ok(jawaban({ devices: [perangkat({ platform: "windows" })] }))).toBe(false);
    const { removed_at: _hapus, ...tanpaRemoved } = perangkat();
    expect(ok(jawaban({ devices: [tanpaRemoved] }))).toBe(false);
    expect(ok({ session_id: "sesi0001", status: "aktif", devices: [] })).toBe(false);
  });

  it("menerima batas loss_pct 0 dan 100", () => {
    expect(ok(jawaban({ devices: [perangkat({ loss_pct: 0 }), perangkat({ loss_pct: 100 })] }))).toBe(true);
  });

  it("diekspor lewat indeks paket", () => {
    expect(indeks.skemaDaftarPerangkatJawaban).toBe(skemaDaftarPerangkatJawaban);
  });
});
