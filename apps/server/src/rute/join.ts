/**
 * Rute publik POST /api/join (tugas 3.4): HP bergabung ke sesi dengan kode + nama panggilan,
 * lalu menerima device_id dan token untuk MQTT. Acuan: docs/skema-pesan.md §7, arsitektur.md B2–B4.
 *
 *   ember per IP (150, +2/dtk) ─► zod ─► sesi aktif dengan kode ini?
 *        tidak ─► ember global join gagal: ada → 404 (ember berkurang), habis → 429
 *        ya ─► join dikunci? 403 ─► ember per sesi ─► kuota HP ─► nama unik ─► simpan ─► 201
 *
 * Catatan keamanan:
 * - Kunci ember hanya dari nilai yang sudah dicek: IP dari ipKlien(), sesi_id dari DB (B3).
 * - Ember global join gagal tidak pernah menghalangi kode yang BENAR (B3). Akibatnya ember ini
 *   hanya meredam banjir tebakan dan memberi peringatan di log; pelindung utama adalah ruang
 *   kode ±887 juta ditambah ember per IP (keputusan lead 3.4).
 * - Token hanya dikirim sekali; DB menyimpan hash-nya saja, jawaban memakai no-store (B2).
 * - Dari pengecekan kuota sampai penyimpanan tidak ada `await`, jadi dua join yang datang
 *   bersamaan tidak bisa saling menyalip (better-sqlite3 sinkron). Indeks UNIQUE kerangka
 *   (migrasi 003) tetap menjadi penjaga terakhir.
 */
import type { FastifyInstance } from "fastify";
import { skemaJoinPermintaan, type JoinJawaban } from "@iot/shared";
import type { Repositori } from "../db/repositori.js";
import { buatId } from "../keamanan/acak.js";
import { ipKlien, kunciLajuIp } from "../keamanan/ip-klien.js";
import { pilihNamaUnik } from "../keamanan/nama.js";
import { EmberToken } from "../keamanan/pembatas-laju.js";
import { buatToken, hashToken } from "../keamanan/token.js";
import type { StatusJoin } from "../status-join.js";
import { parse, tolakTerlaluSering } from "./bantu.js";

/** Path WebSocket MQTT yang dikirim ke HP (broker dipasang di tugas 3.5). */
export const PATH_MQTT = "/mqtt";

/** Ember join per IP: longgar, karena ±60 HP sering keluar lewat satu NAT kampus (B3). */
export const BATAS_JOIN_IP = { kapasitas: 150, isiPerDetik: 2 };
/** Ember global untuk join dengan kode SALAH, dari semua IP (B3). */
export const BATAS_JOIN_GAGAL_GLOBAL = { kapasitas: 300, isiPerDetik: 1 };
/** Ember per sesi, dipakai setelah kode terbukti benar (keputusan lead 3.4). */
export const BATAS_JOIN_SESI = { kapasitas: 120, isiPerDetik: 1 };
/** Paling banyak 100 HP aktif (belum dikeluarkan) per sesi. */
export const BATAS_HP_AKTIF = 100;
/** Batas keras semua baris HP per sesi, termasuk yang sudah dikeluarkan (siklus join–keluar). */
export const BATAS_BARIS_HP = 300;

export interface OpsiRuteJoin {
  repo: Repositori;
  jam: () => number;
  statusJoin: StatusJoin;
}

/** Galat SQLite dari indeks unik kerangka nama (migrasi 003)? */
function melanggarNamaUnik(galat: unknown): boolean {
  if (!(galat instanceof Error)) return false;
  const kode = (galat as { code?: unknown }).code;
  return kode === "SQLITE_CONSTRAINT_UNIQUE" && galat.message.includes("nama_kerangka");
}

export function ruteJoin(app: FastifyInstance, opsi: OpsiRuteJoin): void {
  const { repo, statusJoin } = opsi;
  const emberIp = new EmberToken({ ...BATAS_JOIN_IP, jam: opsi.jam });
  const emberGagal = new EmberToken({ ...BATAS_JOIN_GAGAL_GLOBAL, jam: opsi.jam });
  const emberSesi = new EmberToken({ ...BATAS_JOIN_SESI, jam: opsi.jam });

  const pembersih = setInterval(() => {
    emberIp.bersihkan();
    emberGagal.bersihkan();
    emberSesi.bersihkan();
  }, 60_000);
  pembersih.unref();
  app.addHook("onClose", async () => clearInterval(pembersih));

  // no-store dipasang di onSend, yang berjalan untuk SETIAP jawaban rute ini, termasuk galat
  // dari Fastify sendiri (mis. 413 body terlalu besar, JSON rusak) (B2).
  const opsiRute = {
    onSend: async (_req: unknown, balas: { header: (k: string, v: string) => unknown }, isi: unknown) => {
      balas.header("Cache-Control", "no-store");
      return isi;
    },
  };

  app.post("/api/join", opsiRute, async (req, balas) => {
    const ip = kunciLajuIp(ipKlien(req.socket.remoteAddress, req.headers));
    const perIp = emberIp.ambil(ip);
    if (!perIp.boleh) return tolakTerlaluSering(balas, perIp);

    const body = parse(skemaJoinPermintaan, req.body, balas);
    if (!body) return balas;

    const sesi = repo.ambilSesiAktifMenurutKode(body.code);
    if (!sesi) {
      // Kode terbukti salah (atau sesinya sudah selesai): baru di sini ember global berkurang.
      const global = emberGagal.tersedia("global");
      if (!global.boleh) return tolakTerlaluSering(balas, global);
      if (emberGagal.ambil("global").sisa === 0) {
        // Log tanpa kode dan tanpa IP mentah (B2).
        req.log.warn(
          "batas global join gagal tercapai: banyak kode salah dicoba; " +
            "pertimbangkan ganti kode join di panel dosen",
        );
      }
      return balas.status(404).send({ error: "kode_tidak_ditemukan" });
    }

    if (statusJoin.terkunci(sesi.id)) return balas.status(403).send({ error: "join_dikunci" });

    const perSesi = emberSesi.ambil(sesi.id);
    if (!perSesi.boleh) return tolakTerlaluSering(balas, perSesi);

    if (
      repo.hitungPerangkatAktif(sesi.id, "hp") >= BATAS_HP_AKTIF ||
      repo.hitungPerangkat(sesi.id, "hp") >= BATAS_BARIS_HP
    ) {
      return balas.status(403).send({ error: "sesi_penuh" });
    }

    const nama = pilihNamaUnik(body.nickname, (k) => repo.kerangkaDipakai(sesi.id, k));
    if (!nama.ok) {
      return nama.alasan === "nama_tidak_pantas"
        ? balas.status(400).send({ error: "nama_tidak_pantas", fields: ["nickname"] })
        : balas.status(409).send({ error: "nama_dipakai" });
    }

    let id = buatId();
    while (repo.ambilPerangkat(id)) id = buatId();
    const token = buatToken();
    const waktu = opsi.jam();
    try {
      repo.tambahPerangkat({
        id,
        sesi_id: sesi.id,
        nama_panggilan: nama.nama,
        jenis: "hp",
        platform: body.platform,
        token_hash: hashToken(token),
        bergabung_pada: waktu,
      });
    } catch (galat) {
      if (melanggarNamaUnik(galat)) return balas.status(409).send({ error: "nama_dipakai" });
      throw galat;
    }
    repo.catatPeristiwa({
      sesi_id: sesi.id,
      perangkat_id: id,
      waktu,
      jenis: "gabung",
      detail: { platform: body.platform },
    });

    const jawaban: JoinJawaban = {
      device_id: id,
      token,
      session_id: sesi.id,
      session_title: sesi.judul,
      nickname: nama.nama,
      server_time: waktu,
      mqtt_path: PATH_MQTT,
    };
    return balas.status(201).send(jawaban);
  });
}
