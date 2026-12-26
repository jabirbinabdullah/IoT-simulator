/**
 * Rute panel dosen (tugas 3.3): login/logout dan pengelolaan sesi.
 *
 *   setiap /api/dosen/*  → Cache-Control: no-store
 *   POST/PATCH/DELETE    → header Origin wajib cocok (pertahanan CSRF, B7)
 *   selain /login, /logout → cookie login dosen wajib sah (B7)
 *   /login               → batas 5×/menit per IP + ember global login gagal (B3/P4);
 *                          dosen di laptop sendiri (localhost) bebas dari kedua batas itu
 *
 * PAGAR (review 3.3 Q1, R1, R2): semua rute /api/dosen* WAJIB didaftarkan langsung di plugin
 * dosen di bawah ini (bukan di sub-plugin; sub-plugin tanpa fastify-plugin membuat server gagal
 * menyala), supaya selalu melewati penjaga. Lihat pagarRuteDosen().
 *
 * Jawaban galat selalu { error: "<kode>" } tanpa menggemakan isi masukan (B2).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
  idEntitas,
  MAKS_VIRTUAL_AKTIF,
  skemaBuatSesi,
  skemaBuatVirtual,
  type BuatVirtualJawaban,
  type HapusVirtualJawaban,
  skemaGantiNama,
  skemaKeluarkanMassal,
  skemaKunciJoin,
  skemaLoginDosen,
  skemaPerintahDosen,
  skemaRiwayatKueri,
  skemaTantanganPermintaan,
  type GantiNamaJawaban,
  type KeluarkanMassalJawaban,
  type MonitorTokenJawaban,
  type PerintahJawaban,
  type TantanganAktif,
  type SesiDosen,
} from "@iot/shared";
import type { BarisSesi, Repositori } from "../db/repositori.js";
import { buatId, buatKodeJoin } from "../keamanan/acak.js";
import { cekNama } from "../keamanan/nama.js";
import { ipKlien, kunciLajuIp, permintaanLokal, type JenisProxy } from "../keamanan/ip-klien.js";
import { cocokKataSandi, DaftarLoginDosen, LAMA_LOGIN_MS } from "../keamanan/login-dosen.js";
import { EmberToken } from "../keamanan/pembatas-laju.js";
import type { DaftarTokenMonitor } from "../keamanan/token-monitor.js";
import type { LayananIngest } from "../ingest/layanan-ingest.js";
import { PATH_MQTT, type LayananMqtt } from "../mqtt/broker.js";
import type { StatusJoin } from "../status-join.js";
import { melanggarNamaUnik, parse, tolakTerlaluSering } from "./bantu.js";
import { aliranDiawasi, buatLabel, potonganCsv, TUNGGU_EKSPOR_S } from "./ekspor.js";
import { susunDaftarPerangkat } from "./perangkat.js";
import { CacheRiwayat, hitungRentang, susunRiwayat } from "./riwayat.js";

export const NAMA_COOKIE = "dosen";
export const PREFIX_DOSEN = "/api/dosen";
const PATH_COOKIE = PREFIX_DOSEN;

/** Rute yang boleh diakses tanpa cookie login (Origin tetap dicek untuk POST). */
const RUTE_TANPA_LOGIN = new Set([`${PREFIX_DOSEN}/login`, `${PREFIX_DOSEN}/logout`]);

/** Instance plugin dosen yang sudah memasang penjaga. Hanya rute di sini yang boleh /api/dosen*. */
const konteksBerpenjaga = new WeakSet<FastifyInstance>();
/** Aplikasi yang sudah memasang pagarRuteDosen (R2: ruteDosen menolak berjalan tanpa pagar). */
const aplikasiBerpagar = new WeakSet<FastifyInstance>();
/** Penanda di config rute plugin dosen. Simbol, jadi tidak bisa ditiru lewat config biasa. */
// Catatan (review R-b): kode di proses yang sama bisa menyalin simbol ini lewat
// Object.getOwnPropertySymbols; itu di luar model ancaman (mahasiswa tidak menjalankan kode di server).
const TANDA_RUTE_DOSEN = Symbol("ruteDosen");

/**
 * Bentuk path yang dirapikan untuk pemeriksaan pagar: tanpa query, %xx diurai, titik-segmen
 * diselesaikan, huruf kecil, garis miring ganda dirapatkan. Dengan begitu variasi seperti
 * "/API//Dosen", "/api/%64osen", atau "/api/x/../dosen" tetap dikenali sebagai /api/dosen.
 */
export function pathDirapikan(url: string): string {
  let path = url.split("?")[0] ?? "";
  try {
    path = decodeURIComponent(path);
  } catch {
    // %xx rusak: periksa apa adanya
  }
  path = path.replace(/[?#]/g, "_").replace(/\/{2,}/g, "/");
  try {
    path = new URL(path, "http://x").pathname;
  } catch {
    // biarkan apa adanya
  }
  return path.toLowerCase().replace(/\/{2,}/g, "/");
}

/** Buang "skema://host" dari URL bentuk absolut, seperti yang dilakukan router (find-my-way). */
function tanpaBagianHost(url: string): string {
  return url.startsWith("/") ? url : url.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]*/i, "");
}

/**
 * Beberapa tafsiran path untuk satu URL (review R1/R2: S1, S2). Router dan URL-parser tidak
 * selalu sepakat (URL absolut, titik-segmen yang tidak diselesaikan router), jadi pagar
 * memeriksa SEMUA tafsiran; satu saja yang menuju /api/dosen sudah cukup untuk memblokir.
 */
export function tafsiranPath(url: string): string[] {
  const tanpaHost = tanpaBagianHost(url);
  let mentah = tanpaHost.split(/[?#]/)[0] ?? "";
  try {
    mentah = decodeURIComponent(mentah);
  } catch {
    // %xx rusak: periksa apa adanya
  }
  // "\" dibaca sebagai "/" juga (mis. path.join di Windows melakukannya; review ulang Rendah 1).
  const garisMiring = mentah.replace(/\\/g, "/");
  return [
    mentah.toLowerCase().replace(/\/{2,}/g, "/"), // seperti router: ".." TIDAK diselesaikan
    garisMiring.toLowerCase().replace(/\/{2,}/g, "/"),
    pathDirapikan(tanpaHost), // ".." diselesaikan
    pathDirapikan(garisMiring.replace(/\/{2,}/g, "/")),
    pathDirapikan(url),
  ];
}

/** Apakah URL ini (menurut tafsiran mana pun) menuju wilayah /api/dosen? */
export function menujuDosen(url: string): boolean {
  return tafsiranPath(url).some((p) => p.startsWith(PREFIX_DOSEN));
}

/**
 * Pasang di akar aplikasi SEBELUM rute apa pun didaftarkan. Dua lapis (review 3.3 Q1, R1, R2):
 *  1. saat dirakit: rute yang alamatnya (dirapikan) diawali /api/dosen tetapi tidak didaftarkan
 *     langsung di plugin dosen → galat, server gagal menyala;
 *  2. saat melayani: permintaan ke alamat /api/dosen* yang ditangani rute LAIN (mis. rute
 *     parametrik "/api/:x/...", wildcard "/*", atau rute yang terdaftar sebelum pagar) → 404.
 */
export function pagarRuteDosen(app: FastifyInstance): void {
  aplikasiBerpagar.add(app);
  app.addHook("onRoute", function (rute) {
    if (menujuDosen(rute.url) && !konteksBerpenjaga.has(this)) {
      throw new Error(
        `Rute ${String(rute.method)} ${rute.url} harus didaftarkan di plugin dosen ` +
          "(rute/dosen.ts) supaya terjaga cookie dan Origin",
      );
    }
  });
  app.addHook("onRequest", async (req, balas) => {
    const config = req.routeOptions.config as unknown as Record<symbol, unknown> | undefined;
    if (menujuDosen(req.url) && config?.[TANDA_RUTE_DOSEN] !== true) {
      return balas.status(404).send({ error: "tidak_ditemukan" });
    }
  });
}

/** Batas login per IP: 5 percobaan per menit (arsitektur.md §9). */
export const BATAS_LOGIN_IP = { kapasitas: 5, isiPerDetik: 5 / 60 };
/** Ember global login GAGAL untuk semua IP non-localhost: 20 per 10 menit (keputusan lead 3.3). */
export const BATAS_LOGIN_GAGAL_GLOBAL = { kapasitas: 20, isiPerDetik: 20 / 600 };
/** Mulai/batal tantangan: 1 kali per 2 detik per sesi (review 3.8b, R-2). */
export const BATAS_TANTANGAN_SESI = { kapasitas: 1, isiPerDetik: 0.5 };
/** Perintah dosen (K10, B5): 1 per detik per tujuan ("semua" = satu tujuan sendiri). */
export const BATAS_PERINTAH_TUJUAN = { kapasitas: 1, isiPerDetik: 1 };
/** Perintah dosen (K10, B5): 30 per menit per sesi. */
export const BATAS_PERINTAH_SESI = { kapasitas: 30, isiPerDetik: 30 / 60 };
/**
 * Buat/hapus perangkat virtual: 1 per detik per sesi, satu ember untuk POST dan DELETE (review
 * keamanan 3.9a, R2). Tiap POST bisa menulis 1000 baris secara sinkron.
 */
export const BATAS_VIRTUAL_SESI = { kapasitas: 1, isiPerDetik: 1 };
/** Baris perangkat virtual per sesi, termasuk yang sudah dihapus (tugas 3.9a). */
export const MAKS_BARIS_VIRTUAL = 3000;
/**
 * token_hash perangkat virtual: sengaja BUKAN hash SHA-256 (64 hex), jadi cocokToken selalu
 * gagal. Lapis pertama tetap penolakan jenis 'virtual' di autentikasi broker.
 */
export const TOKEN_HASH_VIRTUAL = "virtual";

const METODE_AMAN = new Set(["GET", "HEAD", "OPTIONS"]);

export interface OpsiRuteDosen {
  repo: Repositori;
  kataSandi: string;
  urlPublik: string | null;
  port: number;
  proxy: JenisProxy;
  jam: () => number;
  statusJoin: StatusJoin;
  /** broker MQTT: memutus perangkat yang dikeluarkan (tugas 3.5) */
  mqtt: Pick<
    LayananMqtt,
    | "keluarkanPerangkat"
    | "mulaiTantangan"
    | "batalTantangan"
    | "kirimPerintah"
    | "kirimNamaDiganti"
    | "lupakanVirtual"
  > & {
    /** keadaan langsung per perangkat untuk daftar perangkat (tugas 3.9e) */
    readonly ingest: Pick<LayananIngest, "ambilKeadaan">;
  };
  /** token MQTT hanya-baca untuk proyektor (tugas 3.5) */
  tokenMonitor: DaftarTokenMonitor;
  /** dipanggil saat sesi berakhir/dihapus: siaran MQTT + putuskan klien sesi itu */
  siaranSesiBerakhir: (sesiId: string) => void;
}

/** Origin yang boleh mengubah data: URL tunnel (bila ada) dan laptop dosen sendiri. */
export function originDiizinkan(urlPublik: string | null, port: number): Set<string> {
  const izin = new Set([
    `http://localhost:${port}`,
    `http://127.0.0.1:${port}`,
    `http://[::1]:${port}`,
  ]);
  if (urlPublik) izin.add(new URL(urlPublik).origin);
  return izin;
}

/** Galat SQLite dari indeks unik satu_sesi_aktif (migrasi 004)? */
function melanggarSatuSesiAktif(galat: unknown): boolean {
  if (!(galat instanceof Error)) return false;
  const kode = (galat as { code?: unknown }).code;
  return kode === "SQLITE_CONSTRAINT_UNIQUE" && galat.message.includes("sesi.status");
}

export function ruteDosen(app: FastifyInstance, opsi: OpsiRuteDosen): void {
  if (!aplikasiBerpagar.has(app)) {
    throw new Error("Panggil pagarRuteDosen(app) sebelum ruteDosen() (review 3.3 R2)");
  }
  const { repo, statusJoin } = opsi;
  const login = new DaftarLoginDosen(opsi.jam);
  const emberIp = new EmberToken({ ...BATAS_LOGIN_IP, jam: opsi.jam });
  const emberGagal = new EmberToken({ ...BATAS_LOGIN_GAGAL_GLOBAL, jam: opsi.jam });
  const emberTantangan = new EmberToken({ ...BATAS_TANTANGAN_SESI, jam: opsi.jam });
  const emberPerintahTujuan = new EmberToken({ ...BATAS_PERINTAH_TUJUAN, jam: opsi.jam });
  const emberPerintahSesi = new EmberToken({ ...BATAS_PERINTAH_SESI, jam: opsi.jam });
  const emberVirtual = new EmberToken({ ...BATAS_VIRTUAL_SESI, jam: opsi.jam });
  const izinOrigin = originDiizinkan(opsi.urlPublik, opsi.port);
  // 3.9c opsi A: kotak riwayat yang stabil disimpan; dilupakan saat HP dikeluarkan / sesi dihapus.
  const cacheRiwayat = new CacheRiwayat();
  // 3.9d Q5: paling banyak satu ekspor CSV berjalan di seluruh server.
  let eksporBerjalan = false;

  const pembersih = setInterval(() => {
    emberIp.bersihkan();
    emberTantangan.bersihkan();
    emberPerintahTujuan.bersihkan();
    emberPerintahSesi.bersihkan();
    emberVirtual.bersihkan();
    login.bersihkan();
  }, 60_000);
  pembersih.unref();
  app.addHook("onClose", async () => clearInterval(pembersih));

  const keSesiDosen = (b: BarisSesi): SesiDosen => ({
    id: b.id,
    code: b.kode,
    title: b.judul,
    status: b.status,
    created_at: b.dibuat_pada,
    ended_at: b.selesai_pada,
    join_locked: statusJoin.terkunci(b.id),
  });

  /** Ambil sesi dari parameter path; kirim 400/404 dan kembalikan undefined bila tidak ada. */
  const sesiDariPath = (req: FastifyRequest, balas: FastifyReply): BarisSesi | undefined => {
    const id = idEntitas.safeParse((req.params as { id?: unknown }).id);
    if (!id.success) {
      void balas.status(400).send({ error: "id_tidak_valid" });
      return undefined;
    }
    const sesi = repo.ambilSesi(id.data);
    if (!sesi) void balas.status(404).send({ error: "sesi_tidak_ditemukan" });
    return sesi;
  };

  /**
   * Keluarkan HP (tunggal dan massal, K11): cabut + peristiwa dalam satu transaksi, LALU kirim
   * "dikeluarkan" dan putuskan tiap HP yang baru dicabut (kewajiban 4: setelah token dicabut).
   * Galat MQTT satu HP hanya dicatat ke log, supaya HP lain tetap diputus. Hasil: jumlah dicabut.
   */
  const keluarkanDanPutus = (req: FastifyRequest, sesiId: string, ids: readonly string[]): number => {
    const dicabut = repo.keluarkanPerangkat(sesiId, ids, opsi.jam());
    // Jendela HP yang dicabut tidak lagi dihitung di riwayat → simpanan sesi ini usang.
    if (dicabut.length > 0) cacheRiwayat.lupakan(sesiId);
    for (const id of dicabut) {
      try {
        opsi.mqtt.keluarkanPerangkat(sesiId, id);
      } catch (galat) {
        req.log.error({ err: galat }, "putuskan perangkat yang dikeluarkan gagal");
      }
    }
    return dicabut.length;
  };

  /** Kode join baru yang belum pernah dipakai sesi mana pun. */
  const kodeBaru = (): string => {
    for (let i = 0; i < 50; i++) {
      const kode = buatKodeJoin();
      if (!repo.kodeDipakai(kode)) return kode;
    }
    throw new Error("gagal membuat kode join unik");
  };

  const akhiriAtauHapus = (sesi: BarisSesi) => {
    statusJoin.lupakan(sesi.id);
    if (sesi.status === "aktif") opsi.siaranSesiBerakhir(sesi.id);
  };

  const pluginDosen = async (dosen: FastifyInstance) => {
    konteksBerpenjaga.add(dosen);
    // Tandai setiap rute di sini, supaya pengaman di akar mengenalinya (R1).
    dosen.addHook("onRoute", (rute) => {
      rute.config = { ...(rute.config ?? {}), [TANDA_RUTE_DOSEN]: true } as typeof rute.config;
    });
    // --- penjaga untuk semua /api/dosen/* ---
    dosen.addHook("onRequest", async (req, balas) => {
      balas.header("Cache-Control", "no-store");
      if (!METODE_AMAN.has(req.method)) {
        const origin = req.headers.origin;
        if (typeof origin !== "string" || !izinOrigin.has(origin)) {
          return balas.status(403).send({ error: "origin_ditolak" });
        }
      }
      const url = req.routeOptions.url ?? "";
      if (!RUTE_TANPA_LOGIN.has(url) && !login.sah(req.cookies[NAMA_COOKIE])) {
        return balas.status(401).send({ error: "belum_login" });
      }
    });

    // --- login / logout ---
    dosen.post("/login", async (req, balas) => {
      const lokal = permintaanLokal(req.socket.remoteAddress, req.headers);
      if (!lokal) {
        const ip = kunciLajuIp(ipKlien(req.socket.remoteAddress, req.headers, opsi.proxy));
        const perIp = emberIp.ambil(ip);
        if (!perIp.boleh) return tolakTerlaluSering(balas, perIp);
        // Ember global hanya diintip di sini; baru berkurang bila kata sandi salah.
        const global = emberGagal.tersedia("global");
        if (!global.boleh) return tolakTerlaluSering(balas, global);
      }
      const body = parse(skemaLoginDosen, req.body, balas);
      if (!body) return balas;

      if (!cocokKataSandi(body.password, opsi.kataSandi)) {
        // Log tanpa kata sandi dan tanpa IP mentah (B2).
        req.log.warn({ lokal }, "login dosen gagal");
        if (!lokal && emberGagal.ambil("global").sisa === 0) {
          // Ember baru saja habis: login lewat tunnel ditolak 429 sampai terisi lagi.
          req.log.warn(
            "batas global login gagal tercapai: login lewat tunnel ditolak sementara; " +
              "login dari laptop (localhost) tetap bisa",
          );
        }
        return balas.status(401).send({ error: "kata_sandi_salah" });
      }
      const token = login.masuk();
      void balas.setCookie(NAMA_COOKIE, token, {
        path: PATH_COOKIE,
        httpOnly: true,
        secure: true,
        sameSite: "strict",
        maxAge: LAMA_LOGIN_MS / 1000,
      });
      return balas.status(204).send();
    });

    dosen.post("/logout", async (req, balas) => {
      login.keluar(req.cookies[NAMA_COOKIE]);
      void balas.clearCookie(NAMA_COOKIE, { path: PATH_COOKIE });
      return balas.status(204).send();
    });

    // --- sesi ---
    dosen.get("/sesi", async () => repo.daftarSesi().map(keSesiDosen));

    dosen.post("/sesi", async (req, balas) => {
      const body = parse(skemaBuatSesi, req.body, balas);
      if (!body) return balas;
      // Hanya satu sesi aktif sekaligus (keputusan lead 3.3). Cek ini memberi jawaban yang
      // jelas; penjamin terakhirnya indeks unik satu_sesi_aktif (migrasi 004).
      const tolakAktif = () => balas.status(409).send({ error: "sesi_aktif_masih_ada" });
      if (repo.sesiAktifTerbaru()) return tolakAktif();
      let id = buatId();
      while (repo.ambilSesi(id)) id = buatId();
      try {
        repo.buatSesi({ id, kode: kodeBaru(), judul: body.title, dibuat_pada: opsi.jam() });
      } catch (galat) {
        if (melanggarSatuSesiAktif(galat)) return tolakAktif();
        throw galat;
      }
      return balas.status(201).send(keSesiDosen(repo.ambilSesi(id)!));
    });

    dosen.post("/sesi/:id/akhiri", async (req, balas) => {
      const sesi = sesiDariPath(req, balas);
      if (!sesi) return balas;
      if (sesi.status !== "aktif") return balas.status(409).send({ error: "sesi_sudah_selesai" });
      const waktu = opsi.jam();
      repo.akhiriSesi(sesi.id, waktu);
      repo.catatPeristiwa({ sesi_id: sesi.id, perangkat_id: null, waktu, jenis: "sesi_berakhir" });
      akhiriAtauHapus(sesi);
      return keSesiDosen(repo.ambilSesi(sesi.id)!);
    });

    dosen.delete("/sesi/:id", async (req, balas) => {
      const sesi = sesiDariPath(req, balas);
      if (!sesi) return balas;
      repo.hapusSesi(sesi.id);
      cacheRiwayat.lupakan(sesi.id);
      akhiriAtauHapus(sesi);
      return balas.status(204).send();
    });

    dosen.post("/sesi/:id/kunci-join", async (req, balas) => {
      const sesi = sesiDariPath(req, balas);
      if (!sesi) return balas;
      const body = parse(skemaKunciJoin, req.body, balas);
      if (!body) return balas;
      if (sesi.status !== "aktif") return balas.status(409).send({ error: "sesi_sudah_selesai" });
      statusJoin.atur(sesi.id, body.locked);
      return keSesiDosen(sesi);
    });

    dosen.post("/sesi/:id/ganti-kode", async (req, balas) => {
      const sesi = sesiDariPath(req, balas);
      if (!sesi) return balas;
      if (sesi.status !== "aktif") return balas.status(409).send({ error: "sesi_sudah_selesai" });
      repo.gantiKode(sesi.id, kodeBaru());
      return keSesiDosen(repo.ambilSesi(sesi.id)!);
    });

    // --- tantangan (tugas 3.8b, K5) ---
    dosen.post("/sesi/:id/tantangan", async (req, balas) => {
      const sesi = sesiDariPath(req, balas);
      if (!sesi) return balas;
      const body = parse(skemaTantanganPermintaan, req.body, balas);
      if (!body) return balas;
      if (sesi.status !== "aktif") return balas.status(409).send({ error: "sesi_sudah_selesai" });
      // R-2: mulai dan batal berbagi satu ember per sesi, supaya klik ganda / skrip tidak bisa
      // memutar mulai-batal terus-menerus (tiap putaran menulis DB dan menyiarkan QoS 1).
      const laju = emberTantangan.ambil(sesi.id);
      if (!laju.boleh) return tolakTerlaluSering(balas, laju);
      if (body.action === "batal") {
        if (!opsi.mqtt.batalTantangan(sesi.id)) return balas.status(409).send({ error: "tidak_ada_tantangan" });
        return balas.status(204).send();
      }
      const hasil = opsi.mqtt.mulaiTantangan(sesi.id, {
        kind: body.kind,
        target: body.target,
        durasiS: body.duration_s,
      });
      if (!hasil.ok) return balas.status(409).send({ error: hasil.alasan });
      const t = hasil.tantangan;
      const jawaban: TantanganAktif = { id: t.id, kind: t.kind, target: t.target, ends_at: t.endsAt };
      return balas.status(201).send(jawaban);
    });

    // --- perintah aktuator: getar / warna / pesan (tugas 3.8c, K9, K10, K13) ---
    dosen.post("/sesi/:id/perintah", async (req, balas) => {
      const sesi = sesiDariPath(req, balas);
      if (!sesi) return balas;
      const body = parse(skemaPerintahDosen, req.body, balas);
      if (!body) return balas;
      if (sesi.status !== "aktif") return balas.status(409).send({ error: "sesi_sudah_selesai" });
      if (body.to !== "semua") {
        // P2: hanya HP asli milik sesi ini. Perangkat sesi lain atau virtual dijawab sama
        // dengan yang tidak ada, supaya ID sesi lain tidak bisa diraba.
        const p = repo.ambilPerangkat(body.to);
        if (!p || p.sesi_id !== sesi.id || p.jenis !== "hp") {
          return balas.status(404).send({ error: "perangkat_tidak_ditemukan" });
        }
        if (p.dicabut_pada !== null) return balas.status(409).send({ error: "sudah_dikeluarkan" });
      }
      // K10: kedua ember diintip dulu, baru diambil bersama, supaya permintaan yang ditolak
      // satu ember tidak menghabiskan jatah ember lainnya.
      const kunciTujuan = `${sesi.id}:${body.to}`;
      const perTujuan = emberPerintahTujuan.tersedia(kunciTujuan);
      if (!perTujuan.boleh) return tolakTerlaluSering(balas, perTujuan);
      const perSesi = emberPerintahSesi.tersedia(sesi.id);
      if (!perSesi.boleh) return tolakTerlaluSering(balas, perSesi);
      emberPerintahTujuan.ambil(kunciTujuan);
      emberPerintahSesi.ambil(sesi.id);

      const sent = opsi.mqtt.kirimPerintah(sesi.id, body);
      try {
        // K13: tanpa isi teks/warna/pola; P3: perangkat_id diisi untuk tujuan tunggal.
        repo.catatPeristiwa({
          sesi_id: sesi.id,
          perangkat_id: body.to === "semua" ? null : body.to,
          waktu: opsi.jam(),
          jenis: "perintah",
          detail: { type: body.type, to: body.to === "semua" ? "semua" : "satu", jumlah: sent },
        });
      } catch (galat) {
        // Pesan sudah terkirim; gagal mencatat tidak boleh membuat dosen mengira gagal lalu mengulang.
        req.log.error({ err: galat }, "catat peristiwa perintah gagal");
      }
      const jawaban: PerintahJawaban = { sent };
      return balas.status(200).send(jawaban);
    });

    // --- token monitor untuk proyektor (tugas 3.5) ---
    dosen.post("/monitor-token", async (_req, balas) => {
      const sesi = repo.sesiAktifTerbaru();
      if (!sesi) return balas.status(409).send({ error: "tidak_ada_sesi_aktif" });
      const hasil = opsi.tokenMonitor.buat(sesi.id);
      if (!hasil.ok) return balas.status(409).send({ error: hasil.alasan });
      const jawaban: MonitorTokenJawaban = {
        monitor_id: hasil.monitorId,
        token: hasil.token,
        session_id: sesi.id,
        mqtt_path: PATH_MQTT,
        expires_at: hasil.kedaluwarsa,
      };
      return balas.status(201).send(jawaban);
    });

    // --- keluarkan perangkat: cabut token + kirim "dikeluarkan" + putuskan (tugas 3.5) ---
    dosen.post("/perangkat/:id/keluarkan", async (req, balas) => {
      const id = idEntitas.safeParse((req.params as { id?: unknown }).id);
      if (!id.success) return balas.status(400).send({ error: "id_tidak_valid" });
      const perangkat = repo.ambilPerangkat(id.data);
      // 3.9 (keputusan lead P3/P4): aturannya sama dengan keluarkan massal. Perangkat virtual
      // dijawab sama dengan yang tidak ada (dikelola lewat …/virtual); sesi selesai → 409.
      if (!perangkat || perangkat.jenis !== "hp") {
        return balas.status(404).send({ error: "perangkat_tidak_ditemukan" });
      }
      if (repo.ambilSesi(perangkat.sesi_id)?.status !== "aktif") {
        return balas.status(409).send({ error: "sesi_sudah_selesai" });
      }
      // 3.8d (keputusan lead 9): memakai transaksi yang sama dengan keluarkan massal.
      if (keluarkanDanPutus(req, perangkat.sesi_id, [perangkat.id]) === 0) {
        return balas.status(409).send({ error: "sudah_dikeluarkan" });
      }
      return balas.status(204).send();
    });

    // --- ganti nama panggilan yang tidak pantas (tugas 3.8d, K12, K13) ---
    dosen.patch("/perangkat/:id", async (req, balas) => {
      const id = idEntitas.safeParse((req.params as { id?: unknown }).id);
      if (!id.success) return balas.status(400).send({ error: "id_tidak_valid" });
      const body = parse(skemaGantiNama, req.body, balas);
      if (!body) return balas;
      // Keputusan lead 8: hanya HP asli. Virtual dijawab sama dengan yang tidak ada (seperti P2).
      const p = repo.ambilPerangkat(id.data);
      if (!p || p.jenis !== "hp") return balas.status(404).send({ error: "perangkat_tidak_ditemukan" });
      if (repo.ambilSesi(p.sesi_id)?.status !== "aktif") {
        return balas.status(409).send({ error: "sesi_sudah_selesai" });
      }
      if (p.dicabut_pada !== null) return balas.status(409).send({ error: "sudah_dikeluarkan" });
      const cek = cekNama(body.nickname);
      if (!cek.ok) return balas.status(400).send({ error: cek.alasan });
      // K12: tanpa akhiran otomatis. Nama yang tampak sama dengan nama HP ini sendiri boleh (lead 7).
      if (repo.kerangkaDipakaiSelain(p.sesi_id, cek.kerangka, p.id)) {
        return balas.status(409).send({ error: "nama_dipakai" });
      }
      try {
        if (!repo.gantiNama(p.id, body.nickname)) return balas.status(409).send({ error: "sudah_dikeluarkan" });
      } catch (galat) {
        // Lapis kedua: indeks unik kerangka per sesi (HP aktif).
        if (melanggarNamaUnik(galat)) return balas.status(409).send({ error: "nama_dipakai" });
        throw galat;
      }
      // K13: tanpa peristiwa. Nama di leaderboard ikut berubah pada tick berikutnya (kewajiban 3).
      try {
        opsi.mqtt.kirimNamaDiganti(p.sesi_id, p.id, body.nickname);
      } catch (galat) {
        req.log.error({ err: galat }, "kirim nama_diganti gagal");
      }
      const jawaban: GantiNamaJawaban = { device_id: p.id, nickname: body.nickname };
      return balas.status(200).send(jawaban);
    });

    // --- keluarkan massal (tugas 3.8d, K11) ---
    dosen.post("/sesi/:id/keluarkan-massal", async (req, balas) => {
      const sesi = sesiDariPath(req, balas);
      if (!sesi) return balas;
      const body = parse(skemaKeluarkanMassal, req.body, balas);
      if (!body) return balas;
      if (sesi.status !== "aktif") return balas.status(409).send({ error: "sesi_sudah_selesai" });
      const ids = [...new Set(body.device_ids)];
      // Keputusan lead 4: satu ID yang tidak ada, milik sesi lain, atau virtual → seluruh
      // permintaan ditolak, tanpa ada yang berubah. Jawabannya sama untuk ketiganya (seperti P2).
      for (const id of ids) {
        const p = repo.ambilPerangkat(id);
        if (!p || p.sesi_id !== sesi.id || p.jenis !== "hp") {
          return balas.status(404).send({ error: "perangkat_tidak_ditemukan" });
        }
      }
      const removed = keluarkanDanPutus(req, sesi.id, ids);
      const jawaban: KeluarkanMassalJawaban = { removed, skipped: ids.length - removed };
      return balas.status(200).send(jawaban);
    });

    // --- daftar perangkat untuk panel dosen (tugas 3.9e, P9 + Q1–Q5) ---
    // Hanya baca, hanya dosen, tanpa batas laju (Q4). Sesi aktif dan selesai sama-sama boleh (Q5).
    dosen.get("/sesi/:id/perangkat", async (req, balas) => {
      const sesi = sesiDariPath(req, balas);
      if (!sesi) return balas;
      const jawaban = susunDaftarPerangkat(sesi, repo.daftarPerangkatSesi(sesi.id), (id) =>
        opsi.mqtt.ingest.ambilKeadaan(id),
      );
      return balas.status(200).send(jawaban);
    });

    // --- riwayat untuk grafik (tugas 3.9c, P5) ---
    // Hanya baca, hanya dosen, tanpa batas laju (Q3). Sesi aktif dan selesai sama-sama boleh.
    dosen.get("/sesi/:id/riwayat", async (req, balas) => {
      const sesi = sesiDariPath(req, balas);
      if (!sesi) return balas;
      const kueri = skemaRiwayatKueri.safeParse(req.query ?? {});
      if (!kueri.success) {
        const hanyaBucket = kueri.error.issues.every((i) => i.path[0] === "bucket_s");
        if (hanyaBucket) return balas.status(400).send({ error: "bucket_tidak_valid" });
        return parse(skemaRiwayatKueri, req.query ?? {}, balas) ?? balas;
      }
      const bucketS = kueri.data.bucket_s;
      const rentang = hitungRentang(sesi, opsi.jam(), bucketS);
      // Q5: tidak melebarkan kotak otomatis; panel memilih bucket_s yang lebih besar.
      if (!rentang) return balas.status(400).send({ error: "terlalu_banyak_kotak" });
      const jawaban = susunRiwayat(
        sesi,
        rentang,
        bucketS,
        cacheRiwayat.ambil(sesi, rentang, bucketS, opsi.jam(), (r, dari) => repo.riwayatJendela(sesi.id, r, dari)),
        repo.tantanganSesi(sesi.id),
      );
      return balas.status(200).send(jawaban);
    });

    // --- ekspor CSV (tugas 3.9d, P6–P8 + Q1–Q5) ---
    // Hanya baca, hanya dosen. Sesi aktif dan selesai sama-sama boleh. Kunci dilepas saat aliran
    // ditutup: selesai, klien memutus unduhan, atau galat.
    dosen.get("/sesi/:id/ekspor.csv", async (req, balas) => {
      const sesi = sesiDariPath(req, balas);
      if (!sesi) return balas;
      const headerUnduh = {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="sesi-${sesi.id}.csv"`,
      };
      // HEAD: Fastify menguras aliran sampai habis (seluruh query untuk sia-sia, kunci tertahan).
      // Jawab header saja, tanpa kunci dan tanpa query.
      if (req.method === "HEAD") return balas.status(200).headers(headerUnduh).send();
      if (eksporBerjalan) {
        return balas.status(429).header("Retry-After", String(TUNGGU_EKSPOR_S)).send({ error: "ekspor_berjalan" });
      }
      eksporBerjalan = true;
      let terlepas = false;
      const lepas = () => {
        if (terlepas) return;
        terlepas = true;
        eksporBerjalan = false;
      };
      try {
        const foto = repo.fotoEkspor(sesi.id);
        // Pengawas 2 menit: klien yang berhenti membaca tidak menahan kunci selamanya.
        const aliran = aliranDiawasi(
          potonganCsv({
            repo,
            sesiId: sesi.id,
            mulaiSesi: sesi.dibuat_pada,
            maks: foto.maks,
            label: buatLabel(foto.perangkat),
          }),
        );
        aliran.once("close", lepas);
        return balas.status(200).headers(headerUnduh).send(aliran);
      } catch (galat) {
        lepas();
        throw galat;
      }
    });

    // --- perangkat virtual: buat dan hapus (tugas 3.9a) ---
    dosen.post("/sesi/:id/virtual", async (req, balas) => {
      const sesi = sesiDariPath(req, balas);
      if (!sesi) return balas;
      const body = parse(skemaBuatVirtual, req.body, balas);
      if (!body) return balas;
      if (sesi.status !== "aktif") return balas.status(409).send({ error: "sesi_sudah_selesai" });
      // Batas aktif (§11) dan batas baris (termasuk yang sudah dihapus), supaya buat-hapus berulang
      // tidak membuat tabel membengkak. Seluruh permintaan ditolak; tidak ada yang dibuat sebagian.
      const aktif = repo.hitungPerangkatAktif(sesi.id, "virtual");
      if (
        aktif + body.count > MAKS_VIRTUAL_AKTIF ||
        repo.hitungPerangkat(sesi.id, "virtual") + body.count > MAKS_BARIS_VIRTUAL
      ) {
        return balas.status(409).send({ error: "batas_virtual" });
      }
      // R2: permintaan yang salah (400/404/409) tidak memakan jatah; ember diambil tepat sebelum menulis.
      const laju = emberVirtual.ambil(sesi.id);
      if (!laju.boleh) return tolakTerlaluSering(balas, laju);
      const ids = new Set<string>();
      while (ids.size < body.count) {
        const id = buatId();
        if (!repo.ambilPerangkat(id)) ids.add(id);
      }
      repo.tambahVirtual(sesi.id, [...ids], TOKEN_HASH_VIRTUAL, opsi.jam());
      const jawaban: BuatVirtualJawaban = { created: ids.size, total: aktif + ids.size };
      return balas.status(201).send(jawaban);
    });

    dosen.delete("/sesi/:id/virtual", async (req, balas) => {
      const sesi = sesiDariPath(req, balas);
      if (!sesi) return balas;
      if (sesi.status !== "aktif") return balas.status(409).send({ error: "sesi_sudah_selesai" });
      const laju = emberVirtual.ambil(sesi.id);
      if (!laju.boleh) return tolakTerlaluSering(balas, laju);
      const ids = repo.hapusVirtual(sesi.id, opsi.jam());
      try {
        opsi.mqtt.lupakanVirtual(ids);
      } catch (galat) {
        // DB sudah benar (dicabut); keadaan memori yang tersisa tidak lagi dihitung statistik.
        req.log.error({ err: galat }, "lupakan perangkat virtual gagal");
      }
      const jawaban: HapusVirtualJawaban = { removed: ids.length };
      return balas.status(200).send(jawaban);
    });
  };

  app.register(pluginDosen, { prefix: PREFIX_DOSEN });
}
