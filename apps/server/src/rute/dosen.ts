/**
 * Rute panel dosen (tugas 3.3): login/logout dan pengelolaan sesi.
 *
 *   setiap /api/dosen/*  → Cache-Control: no-store
 *   POST/PATCH/DELETE    → header Origin wajib cocok (pertahanan CSRF, B7)
 *   selain /login, /logout → cookie login dosen wajib sah (B7)
 *   /login               → batas 5×/menit per IP + ember global login gagal (B3/P4);
 *                          dosen di laptop sendiri (localhost) bebas dari kedua batas itu
 *
 * PAGAR (review 3.3 Q1): semua rute /api/dosen* WAJIB didaftarkan langsung di plugin dosen di
 * bawah ini, supaya selalu melewati penjaga di atas. pagarRuteDosen() memasang pemeriksa di
 * akar aplikasi: rute /api/dosen* yang didaftarkan di tempat lain membuat server gagal menyala.
 *
 * Jawaban galat selalu { error: "<kode>" } tanpa menggemakan isi masukan (B2).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
  idEntitas,
  skemaBuatSesi,
  skemaKunciJoin,
  skemaLoginDosen,
  type SesiDosen,
} from "@iot/shared";
import type { z } from "zod";
import type { BarisSesi, Repositori } from "../db/repositori.js";
import { buatId, buatKodeJoin } from "../keamanan/acak.js";
import { ipKlien, kunciLajuIp, permintaanLokal } from "../keamanan/ip-klien.js";
import { cocokKataSandi, DaftarLoginDosen, LAMA_LOGIN_MS } from "../keamanan/login-dosen.js";
import { EmberToken, type HasilAmbil } from "../keamanan/pembatas-laju.js";
import type { StatusJoin } from "../status-join.js";

export const NAMA_COOKIE = "dosen";
export const PREFIX_DOSEN = "/api/dosen";
const PATH_COOKIE = PREFIX_DOSEN;

/** Rute yang boleh diakses tanpa cookie login (Origin tetap dicek untuk POST). */
const RUTE_TANPA_LOGIN = new Set([`${PREFIX_DOSEN}/login`, `${PREFIX_DOSEN}/logout`]);

/** Instance plugin dosen yang sudah memasang penjaga. Hanya rute di sini yang boleh /api/dosen*. */
const konteksBerpenjaga = new WeakSet<FastifyInstance>();

/**
 * Pasang di akar aplikasi SEBELUM rute apa pun didaftarkan. Menolak (melempar galat saat
 * server dirakit) setiap rute /api/dosen* yang tidak didaftarkan langsung di plugin dosen.
 */
export function pagarRuteDosen(app: FastifyInstance): void {
  app.addHook("onRoute", function (rute) {
    if (rute.url.startsWith(PREFIX_DOSEN) && !konteksBerpenjaga.has(this)) {
      throw new Error(
        `Rute ${rute.method} ${rute.url} harus didaftarkan di plugin dosen (rute/dosen.ts) ` +
          "supaya terjaga cookie dan Origin",
      );
    }
  });
}

/** Batas login per IP: 5 percobaan per menit (arsitektur.md §9). */
export const BATAS_LOGIN_IP = { kapasitas: 5, isiPerDetik: 5 / 60 };
/** Ember global login GAGAL untuk semua IP non-localhost: 20 per 10 menit (keputusan lead 3.3). */
export const BATAS_LOGIN_GAGAL_GLOBAL = { kapasitas: 20, isiPerDetik: 20 / 600 };

const METODE_AMAN = new Set(["GET", "HEAD", "OPTIONS"]);

export interface OpsiRuteDosen {
  repo: Repositori;
  kataSandi: string;
  urlPublik: string | null;
  port: number;
  jam: () => number;
  statusJoin: StatusJoin;
  /** dipanggil saat sesi berakhir/dihapus; disambungkan ke MQTT di tugas 3.5 */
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

function detikTunggu(h: HasilAmbil): string {
  // tungguMs bisa Infinity (lihat pembatas-laju.ts); header Retry-After harus angka wajar.
  return String(Number.isFinite(h.tungguMs) ? Math.max(1, Math.ceil(h.tungguMs / 1000)) : 3600);
}

/** Galat SQLite dari indeks unik satu_sesi_aktif (migrasi 004)? */
function melanggarSatuSesiAktif(galat: unknown): boolean {
  if (!(galat instanceof Error)) return false;
  const kode = (galat as { code?: unknown }).code;
  return kode === "SQLITE_CONSTRAINT_UNIQUE" && galat.message.includes("sesi.status");
}

function tolakTerlaluSering(balas: FastifyReply, h: HasilAmbil) {
  return balas.status(429).header("Retry-After", detikTunggu(h)).send({ error: "terlalu_sering" });
}

/** Validasi zod; bila gagal kirim 400 berisi path field saja (tanpa nilai masukan, B2). */
function parse<T extends z.ZodType>(
  skema: T,
  data: unknown,
  balas: FastifyReply,
): z.infer<T> | undefined {
  const hasil = skema.safeParse(data);
  if (hasil.success) return hasil.data;
  void balas.status(400).send({
    error: "permintaan_tidak_valid",
    fields: hasil.error.issues.map((i) => i.path.join(".") || "(body)"),
  });
  return undefined;
}

export function ruteDosen(app: FastifyInstance, opsi: OpsiRuteDosen): void {
  const { repo, statusJoin } = opsi;
  const login = new DaftarLoginDosen(opsi.jam);
  const emberIp = new EmberToken({ ...BATAS_LOGIN_IP, jam: opsi.jam });
  const emberGagal = new EmberToken({ ...BATAS_LOGIN_GAGAL_GLOBAL, jam: opsi.jam });
  const izinOrigin = originDiizinkan(opsi.urlPublik, opsi.port);

  const pembersih = setInterval(() => {
    emberIp.bersihkan();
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
        const ip = kunciLajuIp(ipKlien(req.socket.remoteAddress, req.headers));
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
  };

  app.register(pluginDosen, { prefix: PREFIX_DOSEN });
}
