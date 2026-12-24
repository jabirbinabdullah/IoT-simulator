import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { JENDELA_MIN_MS } from "@iot/shared";
import { bukaBasisData, type BasisData } from "../db/basisdata.js";
import { buatRepositori, type Repositori } from "../db/repositori.js";
import { Penghitung } from "../statistik/penghitung.js";
import {
  BATAS_KERAS_PERANGKAT,
  BATAS_LANGKAH,
  BATAS_LOMPATAN,
  BATAS_PESAN_PERANGKAT,
  CELAH_SEQ_MAKS,
  SELANG_PERISTIWA_STATUS_MS,
  LATENSI_MAKS_MS,
  LayananIngest,
  MAKS_ANTREAN,
  RIWAYAT_LATENSI,
  type IdentitasPerangkat,
} from "./layanan-ingest.js";

const AWAL = 1_764_480_000_000;
const SESI = "sesi0001";
const SESI2 = "sesi0002";
const A: IdentitasPerangkat = { sesiId: SESI, perangkatId: "perang01" };
const B: IdentitasPerangkat = { sesiId: SESI, perangkatId: "perang02" };
const X: IdentitasPerangkat = { sesiId: SESI2, perangkatId: "perang09" };

let db: BasisData;
let repo: Repositori;
let jam: { t: number };
let galat: Array<{ galat: unknown; konteks: string }>;
let ingest: LayananIngest;

const buatIngest = (r: Repositori = repo) =>
  new LayananIngest({ repo: r, jam: () => jam.t, padaGalat: (g, k) => galat.push({ galat: g, konteks: k }) });

beforeEach(() => {
  jam = { t: AWAL };
  galat = [];
  db = bukaBasisData(":memory:");
  repo = buatRepositori(db);
  repo.buatSesi({ id: SESI, kode: "ABC234", judul: "Kelas", dibuat_pada: AWAL });
  // Hanya satu sesi aktif yang boleh ada; sesi kedua dibuat langsung berstatus selesai.
  db.prepare("INSERT INTO sesi (id, kode, judul, status, dibuat_pada, selesai_pada) VALUES (?,?,?,'selesai',?,?)").run(
    SESI2,
    "XYZ234",
    "Lain",
    AWAL,
    AWAL + 1,
  );
  for (const [p, nama] of [
    [A, "Andi"],
    [B, "Bima"],
    [X, "Xena"],
  ] as const) {
    repo.tambahPerangkat({
      id: p.perangkatId,
      sesi_id: p.sesiId,
      nama_panggilan: nama,
      jenis: "hp",
      platform: "android",
      token_hash: "hash",
      bergabung_pada: AWAL,
    });
  }
  ingest = buatIngest();
});
afterEach(() => {
  ingest.berhenti();
  vi.useRealTimers();
  db.close();
});

let seqOtomatis = 0;
const tel = (o: Record<string, unknown> = {}): Buffer =>
  Buffer.from(
    JSON.stringify({
      v: 1,
      seq: seqOtomatis++,
      ts: jam.t,
      window_ms: 5000,
      n: 250,
      activity: "diam",
      confidence: 0.9,
      steps: 0,
      jumps: 0,
      mag_mean: 9.81,
      mag_std: 0.1,
      dom_freq_hz: 0,
      peak_g: 1.02,
      min_g: 0.98,
      battery: 0.8,
      bytes_raw: 12000,
      ...o,
    }),
  );
const status = (state: "online" | "latar" | "offline", ekstra: Record<string, unknown> = {}) =>
  Buffer.from(JSON.stringify({ v: 1, state, ts: jam.t, ...ekstra }));

const peristiwa = (jenis: string) => repo.peristiwaTerbaru(SESI, 500).filter((e) => e.jenis === jenis);
const detail = (jenis: string) => peristiwa(jenis).map((e) => JSON.parse(e.detail ?? "null") as unknown);
const jendelaDb = (perangkat: string) =>
  db.prepare("SELECT * FROM jendela_aktivitas WHERE perangkat_id = ? ORDER BY id").all(perangkat) as Array<
    Record<string, number | string | null>
  >;
const statusDb = (id: string) => repo.ambilPerangkat(id)!.status;

describe("ingest K2: ember pesan per perangkat", () => {
  it("40 pesan pertama lolos, pesan ke-41 ditolak tolak_rate", () => {
    expect(BATAS_PESAN_PERANGKAT).toEqual({ kapasitas: 40, isiPerDetik: 2 });
    for (let i = 0; i < 40; i++) expect(ingest.terima(A, "telemetri", tel()).ok, `pesan ${i}`).toBe(true);
    const h = ingest.terima(A, "telemetri", tel());
    expect(h).toEqual({ ok: false, jenis: "tolak_rate", alasan: "pesan" });
    expect(ingest.panjangAntrean).toBe(40);
    expect(detail("tolak_rate")).toEqual([{ alasan: "pesan" }]);
  });

  it("ember pulih 2 pesan per detik", () => {
    for (let i = 0; i < 40; i++) ingest.terima(A, "telemetri", tel());
    expect(ingest.terima(A, "telemetri", tel()).ok).toBe(false);
    jam.t += 1000; // +2 token
    expect(ingest.terima(A, "telemetri", tel()).ok).toBe(true);
    expect(ingest.terima(A, "telemetri", tel()).ok).toBe(true);
    expect(ingest.terima(A, "telemetri", tel()).ok).toBe(false);
  });

  it("ember dicek SEBELUM parse: payload sampah saat ember kosong dihitung tolak_rate, bukan tolak_skema", () => {
    for (let i = 0; i < 40; i++) ingest.terima(A, "telemetri", tel());
    const h = ingest.terima(A, "telemetri", Buffer.from("{{bukan json"));
    expect(h).toMatchObject({ ok: false, jenis: "tolak_rate" });
    expect(peristiwa("tolak_skema")).toHaveLength(0);
  });

  it("ember tiap perangkat terpisah: banjir A tidak menolak B", () => {
    for (let i = 0; i < 41; i++) ingest.terima(A, "telemetri", tel());
    expect(ingest.terima(B, "telemetri", tel()).ok).toBe(true);
  });

  it("lupakanPerangkat mengosongkan ember dan keadaan, tetapi baris antrean tetap ditulis", () => {
    for (let i = 0; i < 41; i++) ingest.terima(A, "telemetri", tel());
    ingest.lupakanPerangkat(A.perangkatId);
    expect(ingest.ambilKeadaan(A.perangkatId)).toBeUndefined();
    expect(ingest.terima(A, "telemetri", tel()).ok).toBe(true);
    ingest.flush();
    expect(jendelaDb(A.perangkatId)).toHaveLength(41);
  });
});

describe("ingest K1: penolakan skema dicatat dan diredam", () => {
  it("JSON rusak: ok=false tolak_skema, dicatat tanpa nilai masukan", () => {
    const h = ingest.terima(A, "telemetri", Buffer.from("RAHASIA{"));
    expect(h).toEqual({ ok: false, jenis: "tolak_skema", alasan: "json" });
    expect(detail("tolak_skema")).toEqual([{ alasan: "json" }]);
    expect(JSON.stringify(peristiwa("tolak_skema"))).not.toContain("RAHASIA");
    expect(ingest.panjangAntrean).toBe(0);
  });

  it("skema salah: dicatat dengan path field", () => {
    ingest.terima(A, "telemetri", tel({ steps: "x" }));
    expect(detail("tolak_skema")).toEqual([{ alasan: "skema", path: "steps" }]);
  });

  it("ts di luar ±1 hari ditolak dengan alasan ts", () => {
    const h = ingest.terima(A, "telemetri", tel({ ts: AWAL + 2 * 86_400_000 }));
    expect(h).toEqual({ ok: false, jenis: "tolak_skema", alasan: "ts" });
  });

  it("penolakan berulang diredam: 1 baris per menit, lalu baris berikutnya membawa hitungan 'berulang'", () => {
    for (let i = 0; i < 5; i++) ingest.terima(A, "telemetri", Buffer.from("x"));
    expect(detail("tolak_skema")).toEqual([{ alasan: "json" }]);
    jam.t += 59_000;
    ingest.terima(A, "telemetri", Buffer.from("x"));
    expect(peristiwa("tolak_skema")).toHaveLength(1);
    jam.t += 1_000; // genap 60 dtk
    ingest.terima(A, "telemetri", Buffer.from("x"));
    expect(detail("tolak_skema")).toHaveLength(2);
    expect(detail("tolak_skema")).toContainEqual({ alasan: "json", berulang: 5 });
  });

  it("alasan berbeda dicatat terpisah", () => {
    ingest.terima(A, "telemetri", Buffer.from("x"));
    ingest.terima(A, "telemetri", tel({ steps: "x" }));
    expect(peristiwa("tolak_skema")).toHaveLength(2);
  });

  it("bersihkan() menulis hitungan yang masih tertunda setelah 60 detik", () => {
    for (let i = 0; i < 3; i++) ingest.terima(A, "telemetri", Buffer.from("x"));
    jam.t += 60_000;
    ingest.bersihkan();
    expect(detail("tolak_skema")).toContainEqual({ alasan: "json", berulang: 2 });
  });
});

describe("ingest K3: pemotongan langkah dan lompatan menurut jam server", () => {
  it("izin awal 240 langkah: 12 pesan × 20 langkah penuh, pesan ke-13 dipotong jadi 0", () => {
    expect(BATAS_LANGKAH).toEqual({ kapasitas: 240, isiPerDetik: 4 });
    for (let i = 0; i < 12; i++) ingest.terima(A, "telemetri", tel({ activity: "jalan", steps: 20 }));
    expect(ingest.ambilKeadaan(A.perangkatId)!.langkahTotal).toBe(240);
    ingest.terima(A, "telemetri", tel({ activity: "jalan", steps: 20 }));
    expect(ingest.ambilKeadaan(A.perangkatId)!.langkahTotal).toBe(240);
    ingest.flush();
    const baris = jendelaDb(A.perangkatId);
    expect(baris).toHaveLength(13);
    expect(baris[11]!.langkah).toBe(20);
    expect(baris[12]!.langkah).toBe(0);
    expect(detail("tolak_rate")).toEqual([{ alasan: "langkah_dipotong", dipotong: 20 }]);
  });

  it("izin terisi 4 langkah per detik menurut jam server; nilai di DB = nilai yang dipotong", () => {
    for (let i = 0; i < 12; i++) ingest.terima(A, "telemetri", tel({ activity: "jalan", steps: 20 }));
    jam.t += 1000;
    ingest.terima(A, "telemetri", tel({ activity: "jalan", steps: 20 }));
    ingest.flush();
    expect(jendelaDb(A.perangkatId)[12]!.langkah).toBe(4);
    expect(ingest.ambilKeadaan(A.perangkatId)!.langkahTotal).toBe(244);
  });

  it("T1: jam mundur 1 jam tidak menambah izin, dan izin terisi lagi dari jam baru (tidak membeku)", () => {
    for (let i = 0; i < 12; i++) ingest.terima(A, "telemetri", tel({ activity: "jalan", steps: 20 }));
    jam.t -= 3_600_000;
    ingest.terima(A, "telemetri", tel({ activity: "jalan", steps: 20 })); // izin habis: dipotong jadi 0
    jam.t += 1000;
    ingest.terima(A, "telemetri", tel({ activity: "jalan", steps: 20 })); // 1 detik dari jam baru = 4 langkah
    ingest.flush();
    const baris = jendelaDb(A.perangkatId);
    expect(baris[12]!.langkah).toBe(0);
    expect(baris[13]!.langkah).toBe(4);
  });

  it("izin tidak melebihi kapasitas walau jeda sangat lama", () => {
    ingest.terima(A, "telemetri", tel({ activity: "jalan", steps: 20 }));
    jam.t += 3_600_000;
    for (let i = 0; i < 13; i++) ingest.terima(A, "telemetri", tel({ activity: "jalan", steps: 20 }));
    // 1 + 12 pesan penuh (izin ulang 240) → hanya 12 pesan yang tidak dipotong dari 13
    expect(ingest.ambilKeadaan(A.perangkatId)!.langkahTotal).toBe(20 + 240);
  });

  it("izin lompatan awal 180: 10 pesan × 17 = 170, pesan ke-11 hanya 10 tersimpan, 7 dipotong", () => {
    expect(BATAS_LOMPATAN).toEqual({ kapasitas: 180, isiPerDetik: 3 });
    for (let i = 0; i < 10; i++) ingest.terima(A, "telemetri", tel({ activity: "lompat", jumps: 17 }));
    ingest.terima(A, "telemetri", tel({ activity: "lompat", jumps: 17 }));
    ingest.flush();
    const baris = jendelaDb(A.perangkatId);
    expect(baris[10]!.lompatan).toBe(10);
    expect(ingest.ambilKeadaan(A.perangkatId)!.lompatanTotal).toBe(180);
    expect(detail("tolak_rate")).toEqual([{ alasan: "lompatan_dipotong", dipotong: 7 }]);
  });

  it("lompatan terisi 3 per detik", () => {
    for (let i = 0; i < 11; i++) ingest.terima(A, "telemetri", tel({ activity: "lompat", jumps: 17 }));
    jam.t += 1000;
    ingest.terima(A, "telemetri", tel({ activity: "lompat", jumps: 17 }));
    ingest.flush();
    expect(jendelaDb(A.perangkatId)[11]!.lompatan).toBe(3);
  });

  it("pesan wajar (di bawah izin) tidak dipotong dan tidak ada peristiwa", () => {
    ingest.terima(A, "telemetri", tel({ activity: "jalan", steps: 5 }));
    ingest.flush();
    expect(jendelaDb(A.perangkatId)[0]!.langkah).toBe(5);
    expect(peristiwa("tolak_rate")).toHaveLength(0);
  });
});

describe("ingest K4: pesan hilang dan terlambat", () => {
  it("celah seq dihitung hilang", () => {
    ingest.koneksiBaru(A);
    ingest.terima(A, "telemetri", tel({ seq: 0 }));
    ingest.terima(A, "telemetri", tel({ seq: 1 }));
    jam.t += 1500; // U1: celah 3 hanya masuk akal bila waktu sungguhan sudah berlalu
    ingest.terima(A, "telemetri", tel({ seq: 5 }));
    const k = ingest.ambilKeadaan(A.perangkatId)!;
    expect(k.hilang).toBe(3);
    expect(k.seqMaks).toBe(5);
    expect(k.terlambat).toBe(0);
  });

  it("pesan terlambat atau ganda disimpan tetapi tidak menambah total", () => {
    ingest.koneksiBaru(A);
    ingest.terima(A, "telemetri", tel({ seq: 0, activity: "jalan", steps: 3 }));
    jam.t += 1500; // U1: celah 4 butuh waktu berlalu menurut jam server
    ingest.terima(A, "telemetri", tel({ seq: 5, activity: "jalan", steps: 3 }));
    expect(ingest.terima(A, "telemetri", tel({ seq: 3, activity: "jalan", steps: 3 })).ok).toBe(true);
    expect(ingest.terima(A, "telemetri", tel({ seq: 5, activity: "jalan", steps: 3 })).ok).toBe(true);
    const k = ingest.ambilKeadaan(A.perangkatId)!;
    expect(k.terlambat).toBe(2);
    expect(k.hilang).toBe(4);
    expect(k.langkahTotal).toBe(6);
    expect(ingest.panjangAntrean).toBe(4);
  });

  it("seq pertama berapa pun tidak dihitung hilang", () => {
    ingest.koneksiBaru(A);
    ingest.terima(A, "telemetri", tel({ seq: 77 }));
    expect(ingest.ambilKeadaan(A.perangkatId)!.hilang).toBe(0);
  });

  it("koneksiBaru mereset pelacakan seq: seq kecil setelah sambung ulang tidak dianggap terlambat", () => {
    ingest.koneksiBaru(A);
    ingest.terima(A, "telemetri", tel({ seq: 10 }));
    ingest.koneksiPutus(A);
    ingest.koneksiBaru(A);
    expect(ingest.ambilKeadaan(A.perangkatId)!.seqMaks).toBeNull();
    ingest.terima(A, "telemetri", tel({ seq: 0 }));
    const k = ingest.ambilKeadaan(A.perangkatId)!;
    expect(k.terlambat).toBe(0);
    expect(k.seqMaks).toBe(0);
  });
});

describe("ingest K5: status perangkat ditentukan server", () => {
  it("koneksiBaru membuat status online di DB dan satu peristiwa; panggilan ulang tidak menggandakan", () => {
    ingest.koneksiBaru(A);
    ingest.koneksiBaru(A);
    expect(statusDb(A.perangkatId)).toBe("online");
    expect(peristiwa("online")).toHaveLength(1);
    expect(repo.ambilPerangkat(A.perangkatId)!.terakhir_terlihat).toBe(AWAL);
  });

  it("status latar, offline dari pesan: DB berubah seketika, peristiwa diredam lalu ditulis sekali (status terakhir) setelah selang", () => {
    ingest.koneksiBaru(A);
    ingest.terima(A, "status", status("latar"));
    ingest.terima(A, "status", status("latar")); // tidak berubah → tidak dihitung
    expect(statusDb(A.perangkatId)).toBe("latar");
    ingest.terima(A, "status", status("offline"));
    ingest.terima(A, "status", status("offline"));
    expect(statusDb(A.perangkatId)).toBe("offline");
    // dalam selang 30 dtk hanya baris pertama (online) yang tercatat
    expect(peristiwa("online")).toHaveLength(1);
    expect(peristiwa("latar")).toHaveLength(0);
    expect(peristiwa("offline")).toHaveLength(0);
    jam.t += SELANG_PERISTIWA_STATUS_MS;
    ingest.bersihkan();
    expect(peristiwa("offline")).toHaveLength(1); // tepat sekali
    expect(detail("offline")).toEqual([{ berulang: 2 }]);
    expect(peristiwa("latar")).toHaveLength(0);
    ingest.bersihkan();
    expect(peristiwa("offline")).toHaveLength(1);
  });

  it("koneksiPutus mengubah ke offline seketika; peristiwanya tertulis sekali setelah selang; perangkat tak dikenal diabaikan", () => {
    ingest.koneksiBaru(A);
    ingest.koneksiPutus(A);
    expect(statusDb(A.perangkatId)).toBe("offline");
    expect(() => ingest.koneksiPutus(B)).not.toThrow();
    jam.t += SELANG_PERISTIWA_STATUS_MS;
    ingest.bersihkan();
    expect(peristiwa("offline")).toHaveLength(1);
    expect(peristiwa("online")).toHaveLength(1);
  });

  it("T1: banjir online/latar bergantian: 1 baris langsung, DB selalu status terbaru, lalu 1 baris sisa dengan 'berulang'", () => {
    ingest.koneksiBaru(A);
    for (let i = 0; i < 10; i++) {
      ingest.terima(A, "status", status("latar"));
      expect(statusDb(A.perangkatId)).toBe("latar");
      ingest.terima(A, "status", status("online"));
      expect(statusDb(A.perangkatId)).toBe("online");
    }
    expect(repo.peristiwaTerbaru(SESI, 500).filter((e) => ["online", "latar", "offline"].includes(e.jenis))).toHaveLength(1);
    jam.t += SELANG_PERISTIWA_STATUS_MS - 1;
    ingest.bersihkan(); // belum cukup lama
    expect(repo.peristiwaTerbaru(SESI, 500).filter((e) => e.jenis !== "gabung")).toHaveLength(1);
    jam.t += 1;
    ingest.bersihkan();
    const baris = repo.peristiwaTerbaru(SESI, 500).filter((e) => ["online", "latar", "offline"].includes(e.jenis));
    expect(baris).toHaveLength(2);
    // baris sisa membawa status TERAKHIR dan jumlah perubahan yang diredam (20)
    expect(baris[0]!.jenis).toBe("online");
    expect(JSON.parse(baris[0]!.detail!)).toEqual({ berulang: 20 });
  });

  it("T1: perangkat berbeda diredam terpisah; setelah selang, perubahan berikutnya langsung tercatat", () => {
    ingest.koneksiBaru(A);
    ingest.koneksiBaru(B);
    expect(peristiwa("online")).toHaveLength(2);
    jam.t += SELANG_PERISTIWA_STATUS_MS;
    ingest.koneksiPutus(A);
    expect(peristiwa("offline")).toHaveLength(1);
  });

  it("perangkat yang sudah dicabut tidak menjadi online dan tidak ada peristiwa online", () => {
    repo.cabutPerangkat(A.perangkatId, AWAL + 1);
    ingest.koneksiBaru(A);
    ingest.terima(A, "status", status("latar"));
    expect(statusDb(A.perangkatId)).toBe("offline");
    expect(peristiwa("online")).toHaveLength(0);
    expect(peristiwa("latar")).toHaveLength(0);
  });

  it("pesan status rusak ditolak tanpa mengubah status", () => {
    ingest.koneksiBaru(A);
    const h = ingest.terima(A, "status", Buffer.from('{"v":1,"state":"online"}')); // online wajib ber-ts
    expect(h).toMatchObject({ ok: false, jenis: "tolak_skema" });
    expect(statusDb(A.perangkatId)).toBe("online");
  });
});

describe("ingest K6: latensi", () => {
  it("tanpa selisih jam, latensi null (keadaan dan DB)", () => {
    ingest.terima(A, "telemetri", tel());
    expect(ingest.ambilKeadaan(A.perangkatId)!.latensiTerakhirMs).toBeNull();
    ingest.flush();
    expect(jendelaDb(A.perangkatId)[0]!.latensi_ms).toBeNull();
  });

  it("dengan selisih jam: latensi = terima − (ts + selisih)", () => {
    ingest.terima(A, "status", status("online", { clock_offset_ms: 200 }));
    ingest.terima(A, "telemetri", tel({ ts: AWAL - 1000 }));
    expect(ingest.ambilKeadaan(A.perangkatId)!.offsetJamMs).toBe(200);
    expect(ingest.ambilKeadaan(A.perangkatId)!.latensiTerakhirMs).toBe(800);
    ingest.flush();
    expect(jendelaDb(A.perangkatId)[0]!.latensi_ms).toBe(800);
  });

  it("latensi negatif dipotong ke 0", () => {
    ingest.terima(A, "status", status("online", { clock_offset_ms: 0 }));
    ingest.terima(A, "telemetri", tel({ ts: AWAL + 5000 }));
    expect(ingest.ambilKeadaan(A.perangkatId)!.latensiTerakhirMs).toBe(0);
  });

  it("latensi sangat besar dipotong ke 60000", () => {
    expect(LATENSI_MAKS_MS).toBe(60_000);
    ingest.terima(A, "status", status("online", { clock_offset_ms: 0 }));
    ingest.terima(A, "telemetri", tel({ ts: AWAL - 3_600_000 }));
    expect(ingest.ambilKeadaan(A.perangkatId)!.latensiTerakhirMs).toBe(60_000);
  });
});

describe("ingest: penulisan batch ke DB", () => {
  it("flush menulis jendela dan terakhir_terlihat dalam satu transaksi (satu panggilan simpanBatch)", () => {
    const simpan = vi.fn(repo.simpanBatch);
    ingest = buatIngest({ ...repo, simpanBatch: simpan });
    ingest.terima(A, "telemetri", tel());
    jam.t += 500;
    ingest.terima(B, "telemetri", tel());
    expect(jendelaDb(A.perangkatId)).toHaveLength(0); // belum ditulis sebelum flush
    jam.t += 500;
    ingest.flush();
    expect(simpan).toHaveBeenCalledTimes(1);
    expect(simpan.mock.calls[0]![0]).toHaveLength(2);
    expect(jendelaDb(A.perangkatId)).toHaveLength(1);
    expect(jendelaDb(B.perangkatId)).toHaveLength(1);
    expect(repo.ambilPerangkat(A.perangkatId)!.terakhir_terlihat).toBe(AWAL);
    expect(repo.ambilPerangkat(B.perangkatId)!.terakhir_terlihat).toBe(AWAL + 500);
    expect(ingest.panjangAntrean).toBe(0);
  });

  it("baris jendela memakai jam server dan panjang payload asli", () => {
    const p = tel();
    jam.t += 123;
    ingest.terima(A, "telemetri", p);
    ingest.flush();
    const b = jendelaDb(A.perangkatId)[0]!;
    expect(b.diterima_pada).toBe(AWAL + 123);
    expect(b.bytes_terkirim).toBe(p.length);
    expect(b.sesi_id).toBe(SESI);
  });

  it("flush tanpa isi tidak memanggil DB", () => {
    const simpan = vi.fn(repo.simpanBatch);
    ingest = buatIngest({ ...repo, simpanBatch: simpan });
    ingest.flush();
    expect(simpan).not.toHaveBeenCalled();
  });

  it("antrean penuh (MAKS_ANTREAN): jendela berikutnya dibuang dan dihitung", () => {
    // 300 perangkat bayangan supaya ember per perangkat tidak menolak lebih dulu
    let diterima = 0;
    for (let i = 0; diterima < MAKS_ANTREAN + 3; i++) {
      const h = ingest.terima({ sesiId: SESI, perangkatId: `p${i % 300}` }, "telemetri", tel());
      if (h.ok) diterima++;
    }
    expect(ingest.panjangAntrean).toBe(MAKS_ANTREAN);
    expect(ingest.dibuang).toBe(3);
  });

  it("flush gagal: padaGalat dipanggil, jendela batch dibuang dan dihitung, antrean kosong lagi", () => {
    ingest.terima({ sesiId: SESI, perangkatId: "hantu" }, "telemetri", tel()); // FK gagal
    ingest.terima({ sesiId: SESI, perangkatId: "hantu" }, "telemetri", tel());
    ingest.flush();
    expect(galat).toHaveLength(1);
    expect(galat[0]!.konteks).toMatch(/batch/);
    expect(ingest.dibuang).toBe(2);
    expect(ingest.panjangAntrean).toBe(0);
    // layanan tetap hidup
    ingest.terima(A, "telemetri", tel());
    ingest.flush();
    expect(jendelaDb(A.perangkatId)).toHaveLength(1);
  });

  it("galat dari repositori (bukan FK) juga ditangkap dan tidak dilempar keluar", () => {
    ingest = buatIngest({
      ...repo,
      simpanBatch: () => {
        throw new Error("disk penuh");
      },
    });
    ingest.terima(A, "telemetri", tel());
    expect(() => ingest.flush()).not.toThrow();
    expect(galat).toHaveLength(1);
    expect(ingest.dibuang).toBe(1);
  });

  it("berhenti() menulis sisa antrean dan menghentikan timer", () => {
    vi.useFakeTimers();
    ingest.mulai();
    ingest.terima(A, "telemetri", tel());
    ingest.berhenti();
    expect(jendelaDb(A.perangkatId)).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("mulai() menulis otomatis tiap 1 detik, dan memanggilnya dua kali tidak menggandakan timer", () => {
    vi.useFakeTimers();
    ingest.mulai();
    ingest.mulai();
    expect(vi.getTimerCount()).toBe(1);
    ingest.terima(A, "telemetri", tel());
    vi.advanceTimersByTime(999);
    expect(jendelaDb(A.perangkatId)).toHaveLength(0);
    vi.advanceTimersByTime(1);
    expect(jendelaDb(A.perangkatId)).toHaveLength(1);
  });
});

describe("ingest: selesaiSesi", () => {
  it("sesi aktif: antrean ditulis dulu, perangkat online menjadi offline, keadaan dilupakan", () => {
    ingest.koneksiBaru(A);
    ingest.terima(A, "telemetri", tel());
    ingest.terima(B, "telemetri", tel());
    ingest.selesaiSesi(SESI);
    expect(jendelaDb(A.perangkatId)).toHaveLength(1);
    expect(jendelaDb(B.perangkatId)).toHaveLength(1);
    expect(statusDb(A.perangkatId)).toBe("offline");
    expect(ingest.ambilKeadaan(A.perangkatId)).toBeUndefined();
    expect(ingest.ambilKeadaan(B.perangkatId)).toBeUndefined();
  });

  it("sesi aktif: peristiwa offline tercatat tepat sekali bila selang status sudah lewat", () => {
    ingest.koneksiBaru(A);
    jam.t += SELANG_PERISTIWA_STATUS_MS;
    ingest.selesaiSesi(SESI);
    expect(statusDb(A.perangkatId)).toBe("offline");
    expect(peristiwa("offline")).toHaveLength(1);
  });

  it("T6: perangkat 'online' di DB yang tidak ada di memori (mis. server restart) ikut menjadi offline", () => {
    repo.perbaruiStatusPerangkat(B.perangkatId, "online", AWAL);
    repo.perbaruiStatusPerangkat(X.perangkatId, "online", AWAL);
    ingest.selesaiSesi(SESI);
    expect(statusDb(B.perangkatId)).toBe("offline");
    expect(statusDb(X.perangkatId)).toBe("online"); // sesi lain tidak tersentuh
  });

  it("sesi sudah dihapus: baris sesi itu dibuang (dihitung), baris sesi lain tetap ditulis tanpa galat", () => {
    ingest.terima(X, "telemetri", tel());
    ingest.terima(X, "telemetri", tel());
    ingest.terima(A, "telemetri", tel());
    repo.hapusSesi(SESI2);
    ingest.selesaiSesi(SESI2);
    expect(ingest.dibuang).toBe(2);
    expect(ingest.panjangAntrean).toBe(1);
    expect(ingest.ambilKeadaan(X.perangkatId)).toBeUndefined();
    ingest.flush();
    expect(galat).toHaveLength(0);
    expect(jendelaDb(A.perangkatId)).toHaveLength(1);
  });

  it("selesaiSesi hanya menyentuh perangkat sesi itu", () => {
    ingest.koneksiBaru(A);
    ingest.koneksiBaru(X);
    ingest.selesaiSesi(SESI);
    expect(ingest.ambilKeadaan(X.perangkatId)?.status).toBe("online");
  });

  it("keadaanSesi hanya mengembalikan perangkat dari sesi yang diminta", () => {
    ingest.koneksiBaru(A);
    ingest.koneksiBaru(B);
    ingest.koneksiBaru(X);
    expect([...ingest.keadaanSesi(SESI)].map(([id]) => id).sort()).toEqual([A.perangkatId, B.perangkatId]);
    expect([...ingest.keadaanSesi(SESI2)].map(([id]) => id)).toEqual([X.perangkatId]);
    expect([...ingest.keadaanSesi("tidakada")]).toEqual([]);
  });
});

describe("ingest T2: ember keras memutus koneksi", () => {
  it("200 pesan pertama tidak memicu putus; pesan ke-201 membuat putus=true dan tercatat tolak_rate 'putus'", () => {
    expect(BATAS_KERAS_PERANGKAT).toEqual({ kapasitas: 200, isiPerDetik: 10 });
    for (let i = 0; i < 200; i++) {
      const h = ingest.terima(A, "telemetri", Buffer.from("x"));
      expect(h.ok).toBe(false);
      expect("putus" in h && h.putus, `pesan ${i}`).toBeFalsy();
    }
    const h = ingest.terima(A, "telemetri", Buffer.from("x"));
    expect(h).toEqual({ ok: false, jenis: "tolak_rate", alasan: "putus", putus: true });
    expect(detail("tolak_rate")).toContainEqual({ alasan: "putus" });
    expect(detail("tolak_rate")).toContainEqual({ alasan: "pesan" });
  });

  it("ember keras pulih 10 pesan per detik dan terpisah per perangkat", () => {
    for (let i = 0; i < 201; i++) ingest.terima(A, "telemetri", Buffer.from("x"));
    expect(ingest.terima(B, "telemetri", tel()).ok).toBe(true);
    jam.t += 1000;
    const h = ingest.terima(A, "telemetri", Buffer.from("x"));
    expect("putus" in h && h.putus).toBeFalsy();
  });

  it("lupakanPerangkat mengosongkan ember keras", () => {
    for (let i = 0; i < 201; i++) ingest.terima(A, "telemetri", Buffer.from("x"));
    ingest.lupakanPerangkat(A.perangkatId);
    const h = ingest.terima(A, "telemetri", tel());
    expect(h.ok).toBe(true);
  });
});

describe("ingest T3: celah seq sangat besar dianggap reset", () => {
  it("celah tepat 1000 dihitung hilang; celah 1001 tidak", () => {
    expect(CELAH_SEQ_MAKS).toBe(1000);
    ingest.koneksiBaru(A);
    ingest.terima(A, "telemetri", tel({ seq: 0 }));
    jam.t += 1001 * JENDELA_MIN_MS; // U1: waktu cukup untuk 1000 jendela terlewat
    ingest.terima(A, "telemetri", tel({ seq: 1001 })); // celah 1000
    expect(ingest.ambilKeadaan(A.perangkatId)!.hilang).toBe(1000);
    jam.t += 1100 * JENDELA_MIN_MS; // waktu lebih dari cukup, tetapi celah 1001 melewati batas mutlak
    ingest.terima(A, "telemetri", tel({ seq: 1001 + 1002 })); // celah 1001
    const k = ingest.ambilKeadaan(A.perangkatId)!;
    expect(k.hilang).toBe(1000);
    expect(k.seqMaks).toBe(2003);
  });

  it("seq raksasa tidak merusak hitungan hilang, dan pelacakan lanjut dari seq baru", () => {
    ingest.koneksiBaru(A);
    ingest.terima(A, "telemetri", tel({ seq: 3 }));
    ingest.terima(A, "telemetri", tel({ seq: 2_000_000_000 }));
    expect(ingest.ambilKeadaan(A.perangkatId)!.hilang).toBe(0);
    ingest.terima(A, "telemetri", tel({ seq: 2_000_000_002 }));
    const k = ingest.ambilKeadaan(A.perangkatId)!;
    expect(k.hilang).toBe(1);
    expect(k.seqMaks).toBe(2_000_000_002);
  });
});

describe("ingest U1: celah seq dibatasi oleh waktu sungguhan (jam server)", () => {
  it("serangan: seq lompat 1000 tiap pesan dengan laju wajar tidak menggelembungkan 'hilang'", () => {
    ingest.koneksiBaru(A);
    let seq = 0;
    for (let i = 0; i < 30; i++) {
      ingest.terima(A, "telemetri", tel({ seq }));
      seq += 1001; // celah tepat 1000 pada pesan berikutnya
      jam.t += 2000; // satu jendela 2 detik: paling banyak 5 jendela boleh terlewat
    }
    const k = ingest.ambilKeadaan(A.perangkatId)!;
    expect(k.hilang).toBe(0);
    expect(k.seqMaks).toBe(29 * 1001); // pelacakan tetap lanjut dari seq baru
  });

  it("kehilangan sungguhan (jendela 2000 ms, 10 detik berlalu) tetap dihitung", () => {
    ingest.koneksiBaru(A);
    ingest.terima(A, "telemetri", tel({ seq: 0, window_ms: 2000 }));
    jam.t += 10_000;
    ingest.terima(A, "telemetri", tel({ seq: 5, window_ms: 2000 })); // seq 1-4 hilang
    expect(ingest.ambilKeadaan(A.perangkatId)!.hilang).toBe(4);
  });

  it("batas: celah sama dengan jatah dihitung, celah jatah+1 dianggap reset", () => {
    ingest.koneksiBaru(A);
    ingest.terima(A, "telemetri", tel({ seq: 0 }));
    jam.t += 1500; // jatah = floor(1500/500) + 1 = 4
    ingest.terima(A, "telemetri", tel({ seq: 5 })); // celah 4 = jatah
    expect(ingest.ambilKeadaan(A.perangkatId)!.hilang).toBe(4);
    jam.t += 1500; // jatah 4 lagi
    ingest.terima(A, "telemetri", tel({ seq: 11 })); // celah 5 = jatah+1
    const k = ingest.ambilKeadaan(A.perangkatId)!;
    expect(k.hilang).toBe(4);
    expect(k.seqMaks).toBe(11);
  });

  it("telemetri pertama sejak koneksi baru: jatah hanya 1 (celah 2 pada pesan kedua di detik yang sama tidak dihitung)", () => {
    ingest.koneksiBaru(A);
    ingest.terima(A, "telemetri", tel({ seq: 0 }));
    ingest.terima(A, "telemetri", tel({ seq: 2 })); // celah 1 = jatah (selang 0 → 1)
    expect(ingest.ambilKeadaan(A.perangkatId)!.hilang).toBe(1);
    ingest.terima(A, "telemetri", tel({ seq: 5 })); // celah 2 > jatah 1
    expect(ingest.ambilKeadaan(A.perangkatId)!.hilang).toBe(1);
  });
});

describe("ingest U2: lupakanPerangkat membuang hitungan status yang tertunda", () => {
  it("tidak ada baris sisa untuk perangkat yang dilupakan; sisa perangkat lain tetap ditulis", () => {
    ingest.koneksiBaru(A);
    ingest.koneksiBaru(B);
    ingest.terima(A, "status", status("latar")); // diredam
    ingest.terima(B, "status", status("latar")); // diredam
    ingest.lupakanPerangkat(A.perangkatId);
    jam.t += SELANG_PERISTIWA_STATUS_MS;
    ingest.bersihkan();
    const baris = repo.peristiwaTerbaru(SESI, 500).filter((e) => ["online", "latar", "offline"].includes(e.jenis));
    const milikA = baris.filter((e) => e.perangkat_id === A.perangkatId);
    const milikB = baris.filter((e) => e.perangkat_id === B.perangkatId);
    expect(milikA).toHaveLength(1); // hanya "online" awal
    expect(milikA[0]!.jenis).toBe("online");
    expect(milikB).toHaveLength(2); // "online" awal + sisa
    expect(milikB.some((e) => e.jenis === "latar" && JSON.parse(e.detail!).berulang === 1)).toBe(true);
  });
});

describe("ingest: penghitung metrik (3.7a)", () => {
  let ph: Penghitung;
  beforeEach(() => {
    ph = new Penghitung();
    ingest.berhenti();
    ingest = new LayananIngest({
      repo,
      jam: () => jam.t,
      penghitung: ph,
      padaGalat: (g, k) => galat.push({ galat: g, konteks: k }),
    });
  });

  it("penolakan skema dihitung per pesan rusak", () => {
    ingest.terima(A, "telemetri", Buffer.from("{{rusak"));
    ingest.terima(A, "telemetri", tel({ n: -1 }));
    ingest.terima(A, "status", Buffer.from("{}"));
    const a = ph.ambil(SESI);
    expect(a.ditolak).toEqual({ acl: 0, schema: 3, rate: 0 });
    expect(a.sampel).toBe(0);
  });

  it("penolakan rate: ember pesan dan ember keras (putus) sama-sama dihitung", () => {
    let ok = 0;
    for (let i = 0; i < 201; i++) if (ingest.terima(A, "telemetri", tel()).ok) ok++;
    expect(ok).toBe(BATAS_PESAN_PERANGKAT.kapasitas);
    // 160 ditolak ember pesan + 1 ember keras (putus)
    expect(ph.ambil(SESI).ditolak).toEqual({ acl: 0, schema: 0, rate: 201 - 40 });
  });

  it("pemotongan langkah dan lompatan BUKAN penolakan rate", () => {
    for (let i = 0; i < 13; i++) ingest.terima(A, "telemetri", tel({ steps: 20 }));
    expect(detail("tolak_rate")).toHaveLength(1); // memang ada peristiwa pemotongan
    expect(ph.ambil(SESI).ditolak.rate).toBe(0);
    for (let i = 0; i < 11; i++) ingest.terima(B, "telemetri", tel({ jumps: 17 }));
    expect(ph.ambil(SESI).ditolak.rate).toBe(0);
  });

  it("sampel dan byte mentah dihitung untuk telemetri sah, tidak untuk status", () => {
    ingest.terima(A, "telemetri", tel({ n: 250, bytes_raw: 12000 }));
    ingest.terima(A, "telemetri", tel({ n: 100, bytes_raw: 4800 }));
    ingest.terima(A, "status", status("online"));
    const a = ph.ambil(SESI);
    expect(a.sampel).toBe(350);
    expect(a.byteMentah).toBe(16800);
  });

  it("T7: bytes_raw yang dibesar-besarkan dibatasi n x 64", () => {
    ingest.terima(A, "telemetri", tel({ n: 10, bytes_raw: 100000 }));
    expect(ph.ambil(SESI)).toMatchObject({ sampel: 10, byteMentah: 640 });
  });

  it("R3: telemetri terlambat (seq mundur) dan seq ganda TIDAK dihitung sampelnya", () => {
    ingest.terima(A, "telemetri", tel({ seq: 10, n: 100, bytes_raw: 1000 }));
    ingest.terima(A, "telemetri", tel({ seq: 3, n: 100, bytes_raw: 1000 })); // mundur
    ingest.terima(A, "telemetri", tel({ seq: 10, n: 100, bytes_raw: 1000 })); // ganda
    expect(ingest.ambilKeadaan(A.perangkatId)!.terlambat).toBe(2);
    expect(ph.ambil(SESI)).toMatchObject({ sampel: 100, byteMentah: 1000 });
  });

  it("R3: n dibatasi menurut window_ms (ceil(window_ms/1000 x 200)) lewat ingest", () => {
    // skema mengizinkan n sampai 1000 pada jendela 500 ms; penghitung memotongnya ke 100 sampel
    ingest.terima(A, "telemetri", tel({ window_ms: 500, n: 1000, bytes_raw: 100_000 }));
    expect(ph.ambil(SESI)).toMatchObject({ sampel: 100, byteMentah: 100 * 64 });
  });

  it("baris DB baru dihitung setelah flush berhasil, per sesi", () => {
    ingest.terima(A, "telemetri", tel());
    ingest.terima(B, "telemetri", tel());
    ingest.terima(X, "telemetri", tel());
    expect(ph.ambil(SESI).barisDb).toBe(0); // belum flush
    ingest.flush();
    expect(ph.ambil(SESI).barisDb).toBe(2);
    expect(ph.ambil(SESI2).barisDb).toBe(1);
  });

  it("batch gagal ditulis: baris DB tidak dihitung", () => {
    ingest.terima({ sesiId: SESI, perangkatId: "hantu" }, "telemetri", tel()); // FK gagal
    ingest.flush();
    expect(galat).toHaveLength(1);
    expect(ph.ambil(SESI).barisDb).toBe(0);
  });

  it("selesaiSesi melupakan hitungan sesi itu saja", () => {
    ingest.terima(A, "telemetri", Buffer.from("x"));
    ingest.terima(X, "telemetri", Buffer.from("x"));
    expect(ph.ukuran).toBe(2);
    ingest.selesaiSesi(SESI);
    expect(ph.ukuran).toBe(1);
    expect(ph.ambil(SESI).ditolak.schema).toBe(0);
    expect(ph.ambil(SESI2).ditolak.schema).toBe(1);
  });

  it("tanpa penghitung (opsi kosong) ingest tetap jalan", () => {
    ingest.berhenti();
    ingest = buatIngest();
    expect(ingest.terima(A, "telemetri", tel()).ok).toBe(true);
    expect(ingest.terima(A, "telemetri", Buffer.from("x")).ok).toBe(false);
  });
});

describe("ingest R2: galat penghitung setelah batch berhasil", () => {
  it("penghitung.barisDb yang melempar: batch tetap tertulis, tidak ada log 'batch gagal', dibuang tetap 0", () => {
    const rusak = new Penghitung();
    rusak.barisDb = () => {
      throw new Error("penghitung rusak");
    };
    ingest.berhenti();
    ingest = new LayananIngest({
      repo,
      jam: () => jam.t,
      penghitung: rusak,
      padaGalat: (g, k) => galat.push({ galat: g, konteks: k }),
    });
    ingest.terima(A, "telemetri", tel());
    ingest.terima(B, "telemetri", tel());
    expect(() => ingest.flush()).not.toThrow();
    expect(jendelaDb(A.perangkatId)).toHaveLength(1);
    expect(jendelaDb(B.perangkatId)).toHaveLength(1);
    expect(galat.filter((g) => g.konteks === "simpan batch ingest gagal")).toHaveLength(0);
    expect(galat).toHaveLength(0);
    expect(ingest.dibuang).toBe(0);
  });

  it("batch yang memang gagal tetap dilaporkan dan dihitung dibuang (R2 tidak melemahkan galat asli)", () => {
    const ph = new Penghitung();
    ingest.berhenti();
    ingest = new LayananIngest({
      repo,
      jam: () => jam.t,
      penghitung: ph,
      padaGalat: (g, k) => galat.push({ galat: g, konteks: k }),
    });
    ingest.terima({ sesiId: SESI, perangkatId: "hantu" }, "telemetri", tel()); // FK gagal
    ingest.flush();
    expect(galat.map((g) => g.konteks)).toEqual(["simpan batch ingest gagal"]);
    expect(ingest.dibuang).toBe(1);
    expect(ph.ambil(SESI).barisDb).toBe(0);
  });
});

describe("ingest T3 (3.7c): galat penghitung tidak mengubah hasil ingest", () => {
  const buatRusak = (): Penghitung => {
    const ph = new Penghitung();
    for (const nama of ["tolak", "telemetri", "lupakan"] as const) {
      (ph as unknown as Record<string, () => never>)[nama] = () => {
        throw new Error(`penghitung ${nama} rusak`);
      };
    }
    return ph;
  };
  beforeEach(() => {
    ingest.berhenti();
    ingest = new LayananIngest({
      repo,
      jam: () => jam.t,
      penghitung: buatRusak(),
      padaGalat: (g, k) => galat.push({ galat: g, konteks: k }),
    });
  });

  it("ember keras habis: tetap mengembalikan putus=true walau penghitung melempar", () => {
    for (let i = 0; i < 200; i++) ingest.terima(A, "telemetri", Buffer.from("x"));
    let h: ReturnType<LayananIngest["terima"]> | undefined;
    expect(() => {
      h = ingest.terima(A, "telemetri", Buffer.from("x"));
    }).not.toThrow();
    expect(h).toEqual({ ok: false, jenis: "tolak_rate", alasan: "putus", putus: true });
    expect(detail("tolak_rate")).toContainEqual({ alasan: "putus" });
  });

  it("tolak rate (pesan) dan tolak skema tetap dikembalikan dengan benar", () => {
    expect(ingest.terima(A, "telemetri", Buffer.from("{}"))).toMatchObject({ ok: false, jenis: "tolak_skema" });
    expect(peristiwa("tolak_skema")).toHaveLength(1);
    for (let i = 0; i < 40; i++) ingest.terima(B, "telemetri", tel());
    expect(ingest.terima(B, "telemetri", tel())).toEqual({ ok: false, jenis: "tolak_rate", alasan: "pesan" });
  });

  it("telemetri sah tetap ok, dan hitungan seq/hilang/terlambat tetap benar", () => {
    ingest.koneksiBaru(A);
    expect(ingest.terima(A, "telemetri", tel({ seq: 0 })).ok).toBe(true);
    jam.t += 5 * JENDELA_MIN_MS;
    expect(ingest.terima(A, "telemetri", tel({ seq: 4 })).ok).toBe(true); // 3 hilang (1,2,3)
    expect(ingest.ambilKeadaan(A.perangkatId)).toMatchObject({ seqMaks: 4, hilang: 3, terlambat: 0 });
    expect(ingest.terima(A, "telemetri", tel({ seq: 2 })).ok).toBe(true); // datang terlambat
    const k = ingest.ambilKeadaan(A.perangkatId)!;
    expect(k.seqMaks).toBe(4);
    expect(k.hilang).toBe(3); // hitungan hilang tidak dikurangi oleh pesan terlambat
    expect(k.terlambat).toBe(1);
    ingest.flush();
    expect(jendelaDb(A.perangkatId)).toHaveLength(3);
    expect(galat).toHaveLength(0);
  });

  it("selesaiSesi tetap selesai: antrean ditulis, perangkat offline, keadaan dilupakan", () => {
    ingest.koneksiBaru(A);
    ingest.terima(A, "telemetri", tel());
    expect(() => ingest.selesaiSesi(SESI)).not.toThrow();
    expect(jendelaDb(A.perangkatId)).toHaveLength(1);
    expect(statusDb(A.perangkatId)).toBe("offline");
    expect(ingest.ambilKeadaan(A.perangkatId)).toBeUndefined();
  });
});

describe("ingest 3.7b: diterima dan latensiRiwayat", () => {
  beforeEach(() => {
    ingest.terima(A, "status", status("online", { clock_offset_ms: 0 }));
  });

  it("perangkat baru: diterima 0 dan riwayat kosong", () => {
    ingest.koneksiBaru(B);
    const k = ingest.ambilKeadaan(B.perangkatId)!;
    expect(k.diterima).toBe(0);
    expect(k.latensiRiwayat).toEqual([]);
  });

  it("pesan baru menambah diterima dan latensi masuk riwayat", () => {
    ingest.terima(A, "telemetri", tel({ ts: AWAL - 100 }));
    ingest.terima(A, "telemetri", tel({ ts: AWAL - 300 }));
    const k = ingest.ambilKeadaan(A.perangkatId)!;
    expect(k.diterima).toBe(2);
    expect(k.latensiRiwayat).toEqual([100, 300]);
  });

  it("pesan terlambat atau seq ganda tidak menambah diterima maupun riwayat", () => {
    ingest.terima(A, "telemetri", tel({ seq: 10, ts: AWAL - 100 }));
    ingest.terima(A, "telemetri", tel({ seq: 4, ts: AWAL - 900 }));
    ingest.terima(A, "telemetri", tel({ seq: 10, ts: AWAL - 900 }));
    const k = ingest.ambilKeadaan(A.perangkatId)!;
    expect(k.terlambat).toBe(2);
    expect(k.diterima).toBe(1);
    expect(k.latensiRiwayat).toEqual([100]);
  });

  it("tanpa selisih jam (latensi null): diterima naik tetapi riwayat tidak", () => {
    ingest.terima(B, "telemetri", tel());
    const k = ingest.ambilKeadaan(B.perangkatId)!;
    expect(k.diterima).toBe(1);
    expect(k.latensiRiwayat).toEqual([]);
  });

  it("riwayat dibatasi 20 terakhir (yang tertua dibuang)", () => {
    expect(RIWAYAT_LATENSI).toBe(20);
    for (let i = 1; i <= 25; i++) ingest.terima(A, "telemetri", tel({ ts: AWAL - i * 10 }));
    const k = ingest.ambilKeadaan(A.perangkatId)!;
    expect(k.latensiRiwayat).toHaveLength(20);
    expect(k.latensiRiwayat[0]).toBe(60); // pesan ke-6
    expect(k.latensiRiwayat[19]).toBe(250); // pesan ke-25
    expect(k.diterima).toBe(25);
  });

  it("koneksiBaru tidak menghapus riwayat latensi yang sudah ada", () => {
    ingest.terima(A, "telemetri", tel({ ts: AWAL - 50 }));
    ingest.koneksiBaru(A);
    expect(ingest.ambilKeadaan(A.perangkatId)!.latensiRiwayat).toEqual([50]);
  });
});

describe("ingest D6: pulihkanTotal", () => {
  it("mengisi total langkah dan lompatan untuk perangkat yang belum ada di memori", () => {
    ingest.pulihkanTotal(SESI, [
      { perangkat_id: A.perangkatId, langkah: 120, lompatan: 7 },
      { perangkat_id: B.perangkatId, langkah: 5, lompatan: 0 },
    ]);
    expect(ingest.ambilKeadaan(A.perangkatId)).toMatchObject({ langkahTotal: 120, lompatanTotal: 7 });
    expect(ingest.ambilKeadaan(B.perangkatId)).toMatchObject({ langkahTotal: 5, lompatanTotal: 0 });
    expect([...ingest.keadaanSesi(SESI)].map(([id]) => id).sort()).toEqual([A.perangkatId, B.perangkatId]);
  });

  it("tidak menimpa perangkat yang sudah ada di memori", () => {
    ingest.terima(A, "telemetri", tel({ activity: "jalan", steps: 4 }));
    ingest.pulihkanTotal(SESI, [{ perangkat_id: A.perangkatId, langkah: 999, lompatan: 999 }]);
    expect(ingest.ambilKeadaan(A.perangkatId)!.langkahTotal).toBe(4);
  });

  it("daftar kosong tidak melakukan apa-apa", () => {
    ingest.pulihkanTotal(SESI, []);
    expect([...ingest.keadaanSesi(SESI)]).toHaveLength(0);
  });

  it("perangkat hasil pulihan mulai dari status offline dan tanpa telemetri terakhir; total berlanjut", () => {
    ingest.pulihkanTotal(SESI, [{ perangkat_id: A.perangkatId, langkah: 50, lompatan: 2 }]);
    const k = ingest.ambilKeadaan(A.perangkatId)!;
    expect(k.status).toBe("offline");
    expect(k.telemetriTerakhir).toBeNull();
    expect(k.diterima).toBe(0);
    ingest.terima(A, "telemetri", tel({ activity: "jalan", steps: 3 }));
    expect(ingest.ambilKeadaan(A.perangkatId)!.langkahTotal).toBe(53);
  });
});

describe("ingest 3.8b: kait padaTelemetri", () => {
  type Angka = { langkah: number; lompatan: number };
  let panggilan: Array<{ p: IdentitasPerangkat; angka: Angka }>;
  let kait: (p: IdentitasPerangkat, angka: Angka) => void;
  const buatDenganKait = () => {
    ingest.berhenti();
    ingest = new LayananIngest({
      repo,
      jam: () => jam.t,
      padaGalat: (g, k) => galat.push({ galat: g, konteks: k }),
      padaTelemetri: (p, angka) => kait(p, angka),
    });
  };
  beforeEach(() => {
    panggilan = [];
    kait = (p, angka) => {
      panggilan.push({ p, angka });
    };
    buatDenganKait();
  });

  // Skema membatasi satu pesan (jendela 5 dtk) paling banyak 17 lompatan; jumps > 0 hanya untuk
  // activity "lompat" dan steps > 0 tidak boleh bersama "lompat". Jadi izin 180 dihabiskan lewat
  // beberapa pesan (11 x 17 = 187 > 180).
  const lompat = (jumps: number) => tel({ activity: "lompat", jumps, steps: 0 });
  const habiskanIzinLompatan = () => {
    for (let i = 0; i < 11; i++) expect(ingest.terima(A, "telemetri", lompat(17)).ok).toBe(true);
  };

  it("dipanggil sekali untuk telemetri baru dengan identitas koneksi dan angka langkah/lompatan", () => {
    expect(ingest.terima(A, "telemetri", tel({ activity: "jalan", steps: 7 }))).toEqual({ ok: true });
    expect(ingest.terima(A, "telemetri", lompat(3))).toEqual({ ok: true });
    expect(panggilan).toEqual([
      { p: A, angka: { langkah: 7, lompatan: 0 } },
      { p: A, angka: { langkah: 0, lompatan: 3 } },
    ]);
  });

  it("angka yang diberikan sudah dipotong izin K3 (pesan ke-11 hanya mendapat sisa 10 dari 17)", () => {
    habiskanIzinLompatan();
    expect(panggilan).toHaveLength(11);
    expect(panggilan[9]!.angka.lompatan).toBe(17);
    expect(panggilan[10]!.angka.lompatan).toBe(BATAS_LOMPATAN.kapasitas - 170);
    expect(panggilan.reduce((n, c) => n + c.angka.lompatan, 0)).toBe(BATAS_LOMPATAN.kapasitas);
  });

  it("izin habis: kait tetap dipanggil dengan angka 0 pada pesan berikutnya", () => {
    habiskanIzinLompatan();
    ingest.terima(A, "telemetri", lompat(5));
    expect(panggilan).toHaveLength(12);
    expect(panggilan[11]!.angka.lompatan).toBe(0);
  });

  it("izin terisi sebagian setelah jeda: angka mengikuti isi ulang 3 per detik", () => {
    habiskanIzinLompatan();
    jam.t += 2000;
    ingest.terima(A, "telemetri", lompat(17));
    expect(panggilan[11]!.angka.lompatan).toBe(6);
  });

  it("tidak dipanggil untuk telemetri terlambat (seq mundur) atau ganda", () => {
    ingest.terima(A, "telemetri", tel({ seq: 5, activity: "jalan", steps: 1 }));
    ingest.terima(A, "telemetri", tel({ seq: 3, activity: "jalan", steps: 1 }));
    ingest.terima(A, "telemetri", tel({ seq: 5, activity: "jalan", steps: 1 }));
    expect(panggilan).toHaveLength(1);
  });

  it("tidak dipanggil untuk pesan status", () => {
    expect(ingest.terima(A, "status", status("online"))).toEqual({ ok: true });
    expect(ingest.terima(A, "status", status("latar"))).toEqual({ ok: true });
    expect(panggilan).toHaveLength(0);
  });

  it("tidak dipanggil untuk pesan yang ditolak (skema rusak atau ember penuh)", () => {
    expect(ingest.terima(A, "telemetri", Buffer.from("{{bukan json")).ok).toBe(false);
    expect(ingest.terima(A, "telemetri", tel({ jumps: -5 })).ok).toBe(false);
    expect(ingest.terima(A, "telemetri", tel({ jumps: 3 })).ok).toBe(false); // jumps hanya untuk activity lompat
    for (let i = 0; i < 40; i++) ingest.terima(B, "telemetri", tel());
    panggilan.length = 0;
    expect(ingest.terima(B, "telemetri", tel()).ok).toBe(false); // tolak_rate
    expect(panggilan).toHaveLength(0);
  });

  it("tiap perangkat dilaporkan dengan identitasnya sendiri", () => {
    ingest.terima(A, "telemetri", tel());
    ingest.terima(B, "telemetri", tel());
    expect(panggilan.map((c) => c.p.perangkatId)).toEqual([A.perangkatId, B.perangkatId]);
  });

  it("galat di kait tidak mengubah hasil terima, dilaporkan ke padaGalat, dan keadaan tetap terhitung", () => {
    kait = () => {
      throw new Error("kait rusak");
    };
    expect(ingest.terima(A, "telemetri", lompat(2))).toEqual({ ok: true });
    expect(galat).toHaveLength(1);
    expect(galat[0]!.konteks).toContain("kait telemetri");
    expect((galat[0]!.galat as Error).message).toBe("kait rusak");
    expect(ingest.ambilKeadaan(A.perangkatId)).toMatchObject({ langkahTotal: 0, lompatanTotal: 2 });
    expect(ingest.panjangAntrean).toBe(1);
  });

  it("tanpa kait, ingest berjalan seperti biasa", () => {
    ingest.berhenti();
    ingest = buatIngest();
    expect(ingest.terima(A, "telemetri", tel()).ok).toBe(true);
  });
});

describe("ingest 3.9b: perangkat virtual", () => {
  const V: IdentitasPerangkat = { sesiId: SESI, perangkatId: "virt0001", virtual: true };
  const jumlahBaris = () => (db.prepare("SELECT COUNT(*) AS n FROM jendela_aktivitas").get() as { n: number }).n;
  let kait: Array<{ p: IdentitasPerangkat; langkah: number; lompatan: number }>;

  const buatDenganKait = (simpanVirtual?: boolean) => {
    ingest.berhenti();
    ingest = new LayananIngest({
      repo,
      jam: () => jam.t,
      padaGalat: (g, k) => galat.push({ galat: g, konteks: k }),
      padaTelemetri: (p, a) => kait.push({ p, ...a }),
      ...(simpanVirtual !== undefined ? { simpanVirtual } : {}),
    });
  };

  beforeEach(() => {
    kait = [];
    repo.tambahVirtual(SESI, [V.perangkatId], "virtual", AWAL);
    buatDenganKait();
  });

  it("bawaan: jendela virtual lolos tetapi tidak masuk antrean DB dan terakhir_terlihat tidak berubah", () => {
    expect(ingest.terima(V, "telemetri", tel()).ok).toBe(true);
    expect(ingest.panjangAntrean).toBe(0);
    ingest.flush();
    expect(jumlahBaris()).toBe(0);
    expect(repo.ambilPerangkat(V.perangkatId)!.terakhir_terlihat).toBeNull();
  });

  it("simpanVirtual=false eksplisit sama dengan bawaan", () => {
    buatDenganKait(false);
    ingest.terima(V, "telemetri", tel());
    expect(ingest.panjangAntrean).toBe(0);
  });

  it("simpanVirtual=true: jendela virtual masuk antrean dan DB, terakhir_terlihat terisi", () => {
    buatDenganKait(true);
    expect(ingest.terima(V, "telemetri", tel({ activity: "jalan", steps: 2, mag_std: 1.5, dom_freq_hz: 1.8 })).ok).toBe(true);
    expect(ingest.panjangAntrean).toBe(1);
    ingest.flush();
    expect(jendelaDb(V.perangkatId)).toHaveLength(1);
    expect(jendelaDb(V.perangkatId)[0]).toMatchObject({ aktivitas: "jalan", langkah: 2 });
    expect(repo.ambilPerangkat(V.perangkatId)!.terakhir_terlihat).toBe(AWAL);
  });

  it("jendela HP tetap masuk antrean walau simpanVirtual tidak diisi", () => {
    ingest.terima(A, "telemetri", tel());
    ingest.terima(V, "telemetri", tel());
    expect(ingest.panjangAntrean).toBe(1);
    ingest.flush();
    expect(jendelaDb(A.perangkatId)).toHaveLength(1);
    expect(jendelaDb(V.perangkatId)).toHaveLength(0);
  });

  it("kait tantangan tidak dipanggil untuk virtual (juga dengan simpanVirtual), tetapi tetap untuk HP", () => {
    for (const sv of [false, true]) {
      buatDenganKait(sv);
      expect(ingest.terima(V, "telemetri", tel({ activity: "lompat", jumps: 2, peak_g: 2.5, min_g: 0.05 })).ok).toBe(true);
    }
    expect(kait).toHaveLength(0);
    ingest.terima(A, "telemetri", tel());
    expect(kait).toHaveLength(1);
    expect(kait[0]!.p.perangkatId).toBe(A.perangkatId);
  });

  it("status virtual tetap ditulis ke DB tetapi tanpa baris peristiwa, juga setelah bersihkan()", () => {
    ingest.koneksiBaru(V);
    expect(statusDb(V.perangkatId)).toBe("online");
    ingest.koneksiPutus(V);
    expect(statusDb(V.perangkatId)).toBe("offline");
    ingest.koneksiBaru(V);
    ingest.koneksiPutus(V);
    jam.t += 61_000;
    ingest.bersihkan();
    for (const j of ["online", "offline", "latar"]) expect(peristiwa(j)).toHaveLength(0);
  });

  it("selesaiSesi: virtual online menjadi offline tanpa baris peristiwa; HP tetap mencatat (review 3.9b, temuan 1)", () => {
    const V2: IdentitasPerangkat = { sesiId: SESI, perangkatId: "virt0002", virtual: true };
    repo.tambahVirtual(SESI, [V2.perangkatId], "virtual", AWAL);
    ingest.koneksiBaru(V);
    ingest.koneksiBaru(V2);
    ingest.koneksiBaru(A);
    jam.t += SELANG_PERISTIWA_STATUS_MS;
    ingest.selesaiSesi(SESI);
    expect(statusDb(V.perangkatId)).toBe("offline");
    expect(statusDb(V2.perangkatId)).toBe("offline");
    expect(statusDb(A.perangkatId)).toBe("offline");
    expect(peristiwa("offline").map((e) => e.perangkat_id)).toEqual([A.perangkatId]);
    jam.t += 61_000;
    ingest.bersihkan();
    expect(peristiwa("offline").map((e) => e.perangkat_id)).toEqual([A.perangkatId]);
  });

  it("status lewat pesan MQTT virtual juga tanpa peristiwa; HP pembanding tetap mencatat peristiwa", () => {
    ingest.terima(V, "status", status("online"));
    expect(statusDb(V.perangkatId)).toBe("online");
    ingest.terima(A, "status", status("online"));
    expect(peristiwa("online").map((e) => e.perangkat_id)).toEqual([A.perangkatId]);
  });

  it("tolak_rate dan tolak_skema untuk virtual tetap dicatat sebagai peristiwa", () => {
    ingest.terima(V, "telemetri", Buffer.from("{bukan json"));
    expect(peristiwa("tolak_skema").map((e) => e.perangkat_id)).toEqual([V.perangkatId]);
    for (let i = 0; i < 41; i++) ingest.terima(V, "telemetri", tel());
    expect(peristiwa("tolak_rate").map((e) => e.perangkat_id)).toEqual([V.perangkatId]);
  });

  it("ember pesan 40 + 2 per detik berlaku untuk virtual; ember keras mengembalikan 'putus'", () => {
    for (let i = 0; i < 40; i++) expect(ingest.terima(V, "telemetri", tel()).ok).toBe(true);
    expect(ingest.terima(V, "telemetri", tel())).toEqual({ ok: false, jenis: "tolak_rate", alasan: "pesan" });
    jam.t += 1000;
    expect(ingest.terima(V, "telemetri", tel()).ok).toBe(true);
    expect(ingest.terima(V, "telemetri", tel()).ok).toBe(true);
    expect(ingest.terima(V, "telemetri", tel()).ok).toBe(false);
    // banjir sampai ember keras habis
    let putus = false;
    for (let i = 0; i < BATAS_KERAS_PERANGKAT.kapasitas + 5 && !putus; i++) {
      const h = ingest.terima(V, "telemetri", tel());
      if (!h.ok && h.alasan === "putus") putus = true;
    }
    expect(putus).toBe(true);
  });

  it("K3: langkah virtual dipotong sama seperti HP dan dicatat langkah_dipotong", () => {
    buatDenganKait(true);
    for (let i = 0; i < 12; i++) expect(ingest.terima(V, "telemetri", tel({ activity: "jalan", steps: 20 })).ok).toBe(true);
    expect(ingest.ambilKeadaan(V.perangkatId)!.langkahTotal).toBe(240);
    expect(ingest.terima(V, "telemetri", tel({ activity: "jalan", steps: 20 })).ok).toBe(true);
    expect(ingest.ambilKeadaan(V.perangkatId)!.langkahTotal).toBe(240);
    ingest.flush();
    const baris = jendelaDb(V.perangkatId);
    expect(baris).toHaveLength(13);
    expect(baris[12]!.langkah).toBe(0);
    expect(detail("tolak_rate")).toEqual([{ alasan: "langkah_dipotong", dipotong: 20 }]);
  });

  it("seq: celah dihitung hilang, seq mundur dihitung terlambat dan tidak masuk total (seperti HP)", () => {
    ingest.terima(V, "telemetri", tel({ seq: 0, steps: 1, activity: "jalan", mag_std: 1.5, dom_freq_hz: 1.8 }));
    ingest.terima(V, "telemetri", tel({ seq: 2 }));
    ingest.terima(V, "telemetri", tel({ seq: 1, steps: 1, activity: "jalan", mag_std: 1.5, dom_freq_hz: 1.8 }));
    const k = ingest.ambilKeadaan(V.perangkatId)!;
    expect(k.hilang).toBe(1);
    expect(k.terlambat).toBe(1);
    expect(k.diterima).toBe(2);
    expect(k.langkahTotal).toBe(1 + 0);
  });

  it("pesan virtual rusak tidak mengubah keadaan; skema salah ditolak", () => {
    expect(ingest.terima(V, "telemetri", tel({ steps: 3, activity: "lompat" })).ok).toBe(false);
    expect(ingest.ambilKeadaan(V.perangkatId)).toBeUndefined();
    expect(ingest.panjangAntrean).toBe(0);
  });

  it("perangkat virtual yang dilupakan mulai dari keadaan kosong", () => {
    ingest.terima(V, "telemetri", tel({ seq: 5 }));
    ingest.lupakanPerangkat(V.perangkatId);
    expect(ingest.ambilKeadaan(V.perangkatId)).toBeUndefined();
  });
});
