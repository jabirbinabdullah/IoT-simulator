/**
 * Tes unit penjaga ukuran paket MQTT (review 3.5, T1). Tanpa jaringan: hanya Transform.
 */
import { describe, expect, it } from "vitest";
import { GalatPaketTerlaluBesar, MAKS_PAKET_MQTT, PenjagaPaketMqtt } from "./penjaga-paket.js";

/** Varint panjang sisa MQTT. */
function varint(n: number): Buffer {
  const o: number[] = [];
  do {
    let b = n % 128;
    n = Math.floor(n / 128);
    if (n > 0) b |= 0x80;
    o.push(b);
  } while (n > 0);
  return Buffer.from(o);
}

const paket = (jenis: number, isi: Buffer): Buffer => Buffer.concat([Buffer.from([jenis]), varint(isi.length), isi]);

/** Isi penjaga dengan potongan; kembalikan byte yang diteruskan dan galat (bila ada). */
function jalankan(potongan: Buffer[]): { keluar: Buffer; galat: Error | null } {
  const p = new PenjagaPaketMqtt();
  const keluar: Buffer[] = [];
  let galat: Error | null = null;
  p.on("data", (d: Buffer) => keluar.push(d));
  p.on("error", (e) => {
    galat = e;
  });
  for (const c of potongan) {
    if (galat) break;
    p.write(c);
  }
  return { keluar: Buffer.concat(keluar), galat };
}

const perPotongan = (b: Buffer, n: number): Buffer[] => {
  const h: Buffer[] = [];
  for (let i = 0; i < b.length; i += n) h.push(b.subarray(i, i + n));
  return h;
};

/** Menunggu event error asinkron (galat dari _transform dikirim lewat nextTick). */
async function jalankanAsinkron(potongan: Buffer[]): Promise<{ keluar: Buffer; galat: Error | null }> {
  const p = new PenjagaPaketMqtt();
  const keluar: Buffer[] = [];
  let galat: Error | null = null;
  p.on("data", (d: Buffer) => keluar.push(d));
  p.on("error", (e) => {
    galat = e;
  });
  for (const c of potongan) {
    if (galat || p.destroyed) break;
    p.write(c);
    await new Promise<void>((s) => setImmediate(s));
  }
  await new Promise<void>((s) => setImmediate(s));
  return { keluar: Buffer.concat(keluar), galat };
}

describe("penjaga paket MQTT: paket sah", () => {
  it("batas bawaan adalah 2048 byte", () => {
    expect(MAKS_PAKET_MQTT).toBe(2048);
  });

  it("paket kecil diteruskan persis sama byte-per-byte", async () => {
    const b = paket(0x30, Buffer.from("halo-dunia"));
    const { keluar, galat } = await jalankanAsinkron([b]);
    expect(galat).toBeNull();
    expect(keluar.equals(b)).toBe(true);
  });

  it("paket panjang 0 (PINGREQ c0 00) lolos dan paket sesudahnya tetap dibaca", async () => {
    const ping = Buffer.from([0xc0, 0x00]);
    const besar = paket(0x30, Buffer.alloc(MAKS_PAKET_MQTT, 1));
    const semua = Buffer.concat([ping, ping, besar]);
    const { keluar, galat } = await jalankanAsinkron([semua]);
    expect(galat).toBeNull();
    expect(keluar.equals(semua)).toBe(true);
  });

  it("banyak paket dalam satu potongan diteruskan semua", async () => {
    const semua = Buffer.concat([
      paket(0x10, Buffer.alloc(50, 7)),
      paket(0x30, Buffer.alloc(200, 8)),
      Buffer.from([0xc0, 0x00]),
      paket(0x82, Buffer.alloc(5, 9)),
    ]);
    const { keluar, galat } = await jalankanAsinkron([semua]);
    expect(galat).toBeNull();
    expect(keluar.equals(semua)).toBe(true);
  });

  it("header terpotong di beberapa potongan (varint 2 byte dipecah) tetap sah", async () => {
    const b = paket(0x30, Buffer.alloc(1500, 3)); // varint 2 byte
    expect(varint(1500).length).toBe(2);
    const { keluar, galat } = await jalankanAsinkron([b.subarray(0, 1), b.subarray(1, 2), b.subarray(2, 3), b.subarray(3)]);
    expect(galat).toBeNull();
    expect(keluar.equals(b)).toBe(true);
  });

  it("satu byte per potongan: paket sah tetap lolos utuh", async () => {
    const semua = Buffer.concat([paket(0x30, Buffer.alloc(300, 5)), Buffer.from([0xc0, 0x00]), paket(0x30, Buffer.alloc(130, 6))]);
    const { keluar, galat } = await jalankanAsinkron(perPotongan(semua, 1));
    expect(galat).toBeNull();
    expect(keluar.equals(semua)).toBe(true);
  });

  it("panjang tepat 2048 lolos", async () => {
    const b = paket(0x30, Buffer.alloc(2048, 1));
    const { keluar, galat } = await jalankanAsinkron(perPotongan(b, 100));
    expect(galat).toBeNull();
    expect(keluar.equals(b)).toBe(true);
  });

  it("isi paket yang kebetulan berisi byte mirip header tidak membingungkan", async () => {
    // Isi penuh byte 0xff, 0x80, 0x10, dan 0xc0 0x00: kalau dibaca sebagai header akan galat.
    const isi = Buffer.concat([Buffer.alloc(100, 0xff), Buffer.alloc(100, 0x80), Buffer.from([0x10, 0xff, 0xff, 0xff, 0x7f, 0xc0, 0x00])]);
    const semua = Buffer.concat([paket(0x30, isi), paket(0x30, Buffer.from("x"))]);
    const { keluar, galat } = await jalankanAsinkron(perPotongan(semua, 7));
    expect(galat).toBeNull();
    expect(keluar.equals(semua)).toBe(true);
  });
});

describe("penjaga paket MQTT: paket rusak atau terlalu besar", () => {
  it("panjang 2049 menimbulkan galat paket terlalu besar", async () => {
    const { galat } = await jalankanAsinkron([Buffer.concat([Buffer.from([0x30]), varint(2049)])]);
    expect(galat).toBeInstanceOf(GalatPaketTerlaluBesar);
    expect((galat as unknown as Error).message).toContain("melebihi batas");
  });

  it("klaim panjang 10 MB ditolak begitu header selesai, tanpa menunggu isinya", async () => {
    const { keluar, galat } = await jalankanAsinkron([Buffer.concat([Buffer.from([0x10]), varint(10_000_000)])]);
    expect(galat).toBeInstanceOf(GalatPaketTerlaluBesar);
    expect(keluar.length).toBe(0);
  });

  it("klaim terlalu besar yang dikirim satu byte per potongan tetap ditolak", async () => {
    const h = Buffer.concat([Buffer.from([0x10]), varint(10_000_000)]);
    const { galat } = await jalankanAsinkron(perPotongan(h, 1));
    expect(galat).toBeInstanceOf(GalatPaketTerlaluBesar);
  });

  it("varint 5 byte (semua byte sambung) menimbulkan galat panjang rusak", async () => {
    // 0x80 0x80 0x80 0x80 : bernilai 0 tapi tidak pernah berhenti; byte ke-4 masih ada bit sambung.
    const { galat } = await jalankanAsinkron([Buffer.from([0x30, 0x80, 0x80, 0x80, 0x80, 0x01])]);
    expect(galat).toBeInstanceOf(GalatPaketTerlaluBesar);
    expect((galat as unknown as Error).message).toContain("rusak");
  });

  it("paket sah di depan tetap lolos sebelum paket jahat memutus", async () => {
    const baik = paket(0x30, Buffer.from("ok"));
    const { galat } = await jalankanAsinkron([baik, Buffer.from([0x30, 0xff, 0xff, 0x7f])]);
    expect(galat).toBeInstanceOf(GalatPaketTerlaluBesar);
  });
});
