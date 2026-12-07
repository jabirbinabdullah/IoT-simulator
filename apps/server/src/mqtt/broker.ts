/**
 * Broker MQTT (L2) tertanam di proses server: Aedes lewat WebSocket di path /mqtt (ADR-004).
 *
 *   HP/proyektor ──upgrade /mqtt──► [batas koneksi per IP, total, belum-login] ──► ws (maxPayload 4 KB)
 *       ──► penjaga paket MQTT (≤ 2 KB, ≤ 300 paket/+20 per dtk per koneksi; sebelum pengurai Aedes) ──► Aedes: preConnect (bentuk CONNECT) ──► authenticate (token) ──► terhubung
 *       ──► authorizePublish / authorizeSubscribe (acl.ts) ──► 'publish' → ingest (tugas 3.6)
 *
 * Server sendiri mem-publish lewat aedes.publish() langsung (tidak melewati hook ACL).
 *
 * Keamanan (arsitektur.md B2, B3, B8, B9; MUST-DO review 3.2/3.3):
 * - Perangkat yang dicabut atau sesi yang tidak 'aktif' ditolak SEBELUM token dibandingkan.
 * - Kata sandi/token tidak pernah dicatat. Peristiwa hanya menyimpan kode alasan.
 * - Pelanggaran ACL saat publish → klien diputus + peristiwa tolak_acl (keputusan lead 3.5).
 * - Cabut perangkat / sesi berakhir → klien yang sedang tersambung ikut diputus.
 */
import type { EventEmitter } from "node:events";
import type { IncomingMessage } from "node:http";
import { Duplex } from "node:stream";
import { Aedes, type Client } from "aedes";
import type { FastifyInstance } from "fastify";
import { createWebSocketStream, WebSocketServer } from "ws";
import {
  topikPerangkat,
  topikSesi,
  UKURAN_MAKS_PAYLOAD,
  uraiTopik,
  VERSI_SKEMA,
  type Perintah,
  type PerintahDosen,
  type Siaran,
} from "@iot/shared";
import {
  MesinTantangan,
  type Aksi,
  type HasilMulai,
  type JenisTantangan,
  type TantanganBerakhir,
} from "../aturan/mesin-tantangan.js";
import type { Repositori } from "../db/repositori.js";
import { LayananIngest, type IdentitasPerangkat } from "../ingest/layanan-ingest.js";
import { buatIdPendek } from "../keamanan/acak.js";
import { ipKlien, kunciLajuIp } from "../keamanan/ip-klien.js";
import { EmberToken } from "../keamanan/pembatas-laju.js";
import { PeredamPeristiwa, SELANG_PEREDAM_MS } from "../keamanan/peredam-peristiwa.js";
import type { DaftarTokenMonitor } from "../keamanan/token-monitor.js";
import { cocokToken } from "../keamanan/token.js";
import { Agregator } from "../statistik/agregator.js";
import { hitungAman, Penghitung } from "../statistik/penghitung.js";
import { cekConnect, cekPublish, cekSubscribe, type AlasanTolakConnect, type KonteksKlien } from "./acl.js";
import { PenjagaPaketMqtt } from "./penjaga-paket.js";

/** Path WebSocket MQTT (sama dengan mqtt_path di jawaban join). */
export const PATH_MQTT = "/mqtt";
/** Batas satu pesan WebSocket (B9). Payload MQTT sendiri dibatasi 1 KB oleh acl.ts. */
export const MAKS_PAYLOAD_WS = 4 * 1024;
/**
 * Ember upgrade WebSocket per IP: 150, isi ulang 2/detik, sama longgarnya dengan join, karena
 * ±60 HP sering keluar lewat satu NAT kampus (review 3.5 S2; semula 30, +1/detik).
 */
export const BATAS_KONEKSI_IP = { kapasitas: 150, isiPerDetik: 2 };
/** Paling banyak 300 koneksi WebSocket sekaligus (keputusan lead 3.5). */
export const MAKS_KONEKSI = 300;
/** Paling banyak 60 koneksi yang BELUM login sekaligus (review 3.5 S1). */
export const MAKS_BELUM_LOGIN = 60;
/** Koneksi yang tidak menyelesaikan CONNECT dalam 10 detik diputus (review 3.5 S1; bawaan Aedes 30 dtk). */
export const BATAS_WAKTU_CONNECT_MS = 10_000;
/** Peristiwa tolak_auth paling banyak 1× per menit per perangkat per alasan (review 3.5 S2). */
export const SELANG_CATAT_TOLAK_MS = SELANG_PEREDAM_MS;
/** Jeda sebelum memutus klien, supaya pesan "dikeluarkan"/"sesi_berakhir" (QoS 1) sempat sampai. */
export const JEDA_PUTUS_MS = 2000;

export interface OpsiMqtt {
  repo: Repositori;
  jam: () => number;
  tokenMonitor: DaftarTokenMonitor;
  /** bawaan JEDA_PUTUS_MS; tes memakai nilai kecil */
  jedaPutusMs?: number;
  /** bawaan BATAS_WAKTU_CONNECT_MS; tes memakai nilai kecil */
  batasWaktuConnectMs?: number;
  /** bawaan MAKS_KONEKSI; tes memakai nilai kecil untuk menguji jawaban 503 (review akhir 3.5, R-2b) */
  maksKoneksi?: number;
  /** SIMPAN_VIRTUAL=1: jendela perangkat virtual ikut disimpan ke DB (bawaan: tidak, tugas 3.9b) */
  simpanVirtual?: boolean;
}

/** Hasil terbitkanVirtual (tugas 3.9b). */
export type HasilVirtual = { ok: true } | { ok: false; alasan: string };

/** Data satu baris tolak_auth yang menunggu dicatat oleh peredam. */
interface DataTolakAuth {
  ktx: KonteksKlien;
  alasan: string;
}


/**
 * Salinan telemetri untuk diteruskan ke pelanggan (proyektor) dengan `battery: null` (3.10, temuan
 * S-2, aturan C13): level baterai tidak pernah sampai ke proyektor. `null` (bukan dihapus) supaya
 * pesan tetap lolos skemaTelemetri di sisi proyektor. Dipanggil hanya untuk payload yang sudah
 * lolos ingest (JSON sah). Bila gagal diurai, null → pemanggil tidak meneruskan apa pun.
 */
export function telemetriUntukPelanggan(payload: Buffer): Buffer | null {
  try {
    const isi: unknown = JSON.parse(payload.toString("utf8"));
    if (typeof isi !== "object" || isi === null || Array.isArray(isi)) return null;
    return Buffer.from(JSON.stringify({ ...isi, battery: null }));
  } catch {
    return null;
  }
}

const galatAuth = (): Error & { returnCode: 5 } =>
  Object.assign(new Error("tidak berwenang"), { returnCode: 5 as const });

/**
 * CONNECT yang bentuknya ditolak cekConnect (3.10, temuan S-1): dijawab CONNACK lalu soket ditutup.
 * 2 = "identifier rejected" untuk clientId ≠ username; selain itu 5 = "not authorized".
 */
const galatConnect = (alasan: AlasanTolakConnect): Error & { returnCode: 2 | 5 } =>
  Object.assign(new Error(`connect ditolak: ${alasan}`), {
    returnCode: alasan === "client_id_beda" ? (2 as const) : (5 as const),
  });

/**
 * Layanan MQTT: dibuat sinkron, broker dinyalakan di hook onReady Fastify, dimatikan di onClose.
 */
export class LayananMqtt {
  readonly aedes: Aedes;
  /** ingest telemetri/status (tugas 3.6); keadaan per perangkat dibaca statistik di 3.7 */
  readonly ingest: LayananIngest;
  /** penghitung lalu lintas per sesi untuk metrik lapisan (3.7a), dibaca Agregator (3.7b) */
  readonly penghitung: Penghitung;
  /** siaran statistik + metrik tiap 1 dtk (3.7b) */
  readonly agregator: Agregator;
  /** mesin tantangan (3.8b); progres hanya di memori, DB ditulis saat HP selesai/tantangan berakhir (K6) */
  readonly tantangan: MesinTantangan;
  /** payload pesan perangkat yang lolos ingest (untuk authorizeForward) */
  private readonly lolosIngest = new WeakSet<Buffer>();
  /** koneksi lama yang sedang digantikan koneksi baru ber-ID sama (K5) */
  private readonly digantikan = new WeakSet<Client>();
  private readonly konteks = new WeakMap<Client, KonteksKlien>();
  /** alasan tolak bentuk CONNECT dari preConnect, dijawab di authenticate (3.10, S-1) */
  private readonly connectDitolak = new WeakMap<Client, AlasanTolakConnect>();
  /** klien yang sedang tersambung per ID perangkat/monitor (untuk memutus) */
  private readonly klienAktif = new Map<string, Client>();
  private readonly soket = new Set<Duplex>();
  /** soket yang belum login (belum clientReady), untuk batas MAKS_BELUM_LOGIN */
  private readonly belumLogin = new Set<Duplex>();
  /** tolak_auth: paling banyak 1× per menit per "perangkat:alasan", sisanya dihitung (S2, R-B, R-3) */
  private readonly peredamAuth: PeredamPeristiwa<DataTolakAuth>;
  /** log "galat ingest" paling banyak 1× per menit, sisanya dihitung (re-review 3.6, U4) */
  private readonly peredamLogIngest: PeredamPeristiwa<unknown>;
  /** log "galat kait tantangan" paling banyak 1× per menit, sisanya dihitung (review 3.8b, R-3) */
  private readonly peredamLogTantangan: PeredamPeristiwa<unknown>;
  private readonly maksKoneksi: number;
  private readonly batasWaktuConnectMs: number;
  private log: FastifyInstance["log"] | null = null;
  private readonly timer = new Set<NodeJS.Timeout>();
  private readonly emberIp: EmberToken;
  private readonly wss: WebSocketServer;
  private readonly jedaPutusMs: number;
  private pembersih: NodeJS.Timeout | null = null;

  constructor(private readonly opsi: OpsiMqtt) {
    this.jedaPutusMs = opsi.jedaPutusMs ?? JEDA_PUTUS_MS;
    this.maksKoneksi = opsi.maksKoneksi ?? MAKS_KONEKSI;
    this.batasWaktuConnectMs = opsi.batasWaktuConnectMs ?? BATAS_WAKTU_CONNECT_MS;
    this.peredamAuth = new PeredamPeristiwa<DataTolakAuth>({
      jam: opsi.jam,
      // `berulang` = percobaan yang diredam sejak baris sebelumnya (review ulang 3.5 R-B).
      catat: ({ ktx, alasan }, berulang) =>
        this.catatTolak(ktx, "tolak_auth", alasan, berulang > 0 ? { berulang } : {}),
    });
    this.peredamLogIngest = new PeredamPeristiwa<unknown>({
      jam: opsi.jam,
      catat: (galat, berulang) => this.log?.error({ err: galat, berulang }, "galat ingest"),
    });
    this.peredamLogTantangan = new PeredamPeristiwa<unknown>({
      jam: opsi.jam,
      catat: (galat, berulang) => this.log?.error({ err: galat, berulang }, "kait telemetri (tantangan) gagal"),
    });
    this.penghitung = new Penghitung();
    this.tantangan = new MesinTantangan(opsi.jam);
    this.ingest = new LayananIngest({
      repo: opsi.repo,
      jam: opsi.jam,
      penghitung: this.penghitung,
      simpanVirtual: opsi.simpanVirtual ?? false,
      padaGalat: (galat, pesan) => this.log?.error({ err: galat }, pesan),
      // R-3 (review 3.8b): kait ini dipanggil untuk SETIAP telemetri, jadi galatnya ditangkap di
      // sini dan lognya diredam 1× per menit; tanpa itu galat berulang membanjiri log.
      padaTelemetri: (p, angka) => {
        try {
          this.telemetriTantangan(p, angka);
        } catch (galat) {
          this.peredamLogTantangan.lapor("galat_tantangan", galat);
        }
      },
    });
    this.agregator = new Agregator({
      repo: opsi.repo,
      jam: opsi.jam,
      ingest: this.ingest,
      penghitung: this.penghitung,
      terbitkan: (topik, isi) => this.terbitkan(topik, isi, 0, true),
      jumlahKlienSesi: (sesiId) => this.jumlahKlienSesi(sesiId),
      padaGalat: (galat, pesan) => this.log?.error({ err: galat }, pesan),
      tantangan: this.tantangan,
      padaAksi: (aksi) => this.jalankanAksi(aksi),
    });
    this.emberIp = new EmberToken({ ...BATAS_KONEKSI_IP, jam: opsi.jam });
    this.wss = new WebSocketServer({ noServer: true, maxPayload: MAKS_PAYLOAD_WS });
    this.aedes = new Aedes({
      keepaliveLimit: 120,
      connectTimeout: this.batasWaktuConnectMs,
      preConnect: (client, packet, selesai) => {
        const alasan = cekConnect({
          clientId: packet.clientId,
          username: packet.username,
          clean: packet.clean,
          keepalive: packet.keepalive ?? 0,
          will: packet.will
            ? { ...packet.will, retain: packet.will.retain === true, qos: packet.will.qos ?? 0 }
            : null,
        });
        // 3.10 (S-1): JANGAN menjawab false di sini. Aedes sudah mematikan timer batas waktu
        // CONNECT sebelum memanggil preConnect, dan untuk (null, false) ia tidak menutup soket
        // maupun mengirim CONNACK, sehingga soket menggantung sampai klien menyerah. Alasannya
        // dicatat, lalu authenticate (langkah pertama Aedes setelah preConnect, sebelum sesi,
        // Will, atau pendaftaran klien) menjawab CONNACK galat dan Aedes menutup soket.
        if (alasan !== null) this.connectDitolak.set(client, alasan);
        selesai(null, true);
      },
      authenticate: (client, username, password, selesai) => {
        // Bentuk CONNECT dicek SEBELUM token: autentikasi yang berhasil langsung menonaktifkan
        // koneksi lama ber-ID sama (takeover), dan itu tidak boleh terjadi untuk CONNECT cacat.
        const ditolak = this.connectDitolak.get(client);
        if (ditolak !== undefined) return selesai(galatConnect(ditolak), false);
        const ktx = this.autentikasi(username, password);
        if (!ktx) return selesai(galatAuth(), false);
        this.konteks.set(client, ktx);
        // Koneksi lama dengan ID yang sama akan digantikan. Nonaktifkan SEKARANG, sebelum Aedes
        // menutupnya, supaya Last Will "offline"-nya ditolak dan tidak menimpa status "online"
        // koneksi baru (catatan B9 dari review 3.5, K5).
        const lama = this.klienAktif.get(client.id);
        const ktxLama = lama && lama !== client ? this.konteks.get(lama) : undefined;
        if (lama && ktxLama) {
          ktxLama.aktif = false;
          // Putusnya koneksi lama bukan "offline": tidak boleh muncul baris offline palsu (temuan tester 3.6).
          this.digantikan.add(lama);
        }
        selesai(null, true);
      },
      authorizePublish: (client, paket, selesai) => {
        // Server sendiri memakai aedes.publish() yang tidak lewat hook ini. Satu-satunya jalur
        // tanpa klien adalah Last Will dari "broker lain" (tidak ada di sini) → tolak (review 3.5 R2).
        if (!client) return selesai(new Error("publish tanpa klien ditolak"));
        const ktx = this.konteks.get(client);
        const hasil = ktx ? cekPublish(ktx, paket) : ({ ok: false, alasan: "tidak_aktif" } as const);
        if (hasil.ok && ktx?.peran === "perangkat") {
          // Ingest (tugas 3.6): pesan yang gagal skema/laju DIBUANG tanpa memutus klien (K1, K2).
          // Aedes tetap "menerbitkan" paketnya, tetapi authorizeForward hanya meneruskan payload
          // yang tercatat lolos, jadi proyektor tidak pernah menerima pesan rusak.
          const payload = typeof paket.payload === "string" ? Buffer.from(paket.payload) : paket.payload;
          paket.payload = payload;
          const t = uraiTopik(paket.topic);
          if (t && (t.jenis === "telemetri" || t.jenis === "status")) {
            let putus = false;
            const sesiId = ktx.sesiId;
            hitungAman(() => this.penghitung.pesanMasuk(sesiId, payload.length));
            const mulai = performance.now();
            try {
              const h = this.ingest.terima({ sesiId, perangkatId: ktx.perangkatId }, t.jenis, payload);
              if (h.ok) {
                // S-2 (C13): yang diteruskan ke proyektor adalah salinan tanpa baterai. Hanya
                // salinan itu yang didaftarkan lolos, jadi payload asli tidak pernah diteruskan.
                const terusan = t.jenis === "telemetri" ? telemetriUntukPelanggan(payload) : payload;
                if (terusan) {
                  paket.payload = terusan;
                  this.lolosIngest.add(terusan);
                }
              }
              // T2: ember keras habis → putus (galat di hook ini membuat Aedes menutup klien).
              else if (h.putus) putus = true;
              hitungAman(() => this.penghitung.waktuProses(sesiId, performance.now() - mulai));
            } catch (galat) {
              // T9: galat tak terduga = gagal tertutup: pesan tidak diteruskan, broker tetap hidup.
              // U4: log diredam 1× per menit (dengan hitungan `berulang`), supaya tidak membanjiri log.
              this.peredamLogIngest.lapor("galat_ingest", galat);
            }
            // U4: `selesai` dipanggil tepat satu kali, di luar try, supaya galat di dalamnya tidak
            // membuat callback terpanggil dua kali.
            return selesai(putus ? new Error("banjir pesan") : null);
          }
          return selesai(null);
        }
        if (hasil.ok) return selesai(null);
        // "tidak_aktif" = klien sudah dinonaktifkan server (dikeluarkan/sesi berakhir), mis.
        // Last Will-nya. Itu bukan pelanggaran, jadi tidak dicatat (review 3.5 R1).
        if (ktx && hasil.alasan !== "tidak_aktif") {
          this.catatTolak(ktx, "tolak_acl", hasil.alasan);
          hitungAman(() => this.penghitung.tolak(ktx.sesiId, "acl"));
        }
        // Galat → Aedes memutus klien (MQTT 3.1.1 tidak punya kode tolak untuk PUBLISH).
        selesai(new Error("publish ditolak"));
      },
      authorizeSubscribe: (client, langganan, selesai) => {
        const ktx = this.konteks.get(client);
        const hasil = ktx ? cekSubscribe(ktx, langganan.topic, langganan.qos) : null;
        if (!hasil?.ok) return selesai(null, null); // granted 0x80, klien tidak diputus
        selesai(null, { ...langganan, qos: hasil.qos });
      },
      // Pesan perangkat (telemetri/status) hanya diteruskan ke pelanggan (proyektor) bila lolos
      // ingest. Aedes membungkus paket tetapi memakai Buffer payload yang SAMA, jadi WeakSet
      // berdasarkan Buffer itu cukup. Gagal tertutup: yang tidak tercatat tidak diteruskan.
      authorizeForward: (client, paket) => {
        const t = uraiTopik(paket.topic);
        if (t && (t.jenis === "telemetri" || t.jenis === "status")) {
          if (!(Buffer.isBuffer(paket.payload) && this.lolosIngest.has(paket.payload))) return null;
        }
        // Review 3.8c R-A: perintah untuk satu HP (mis. pesan pribadi dosen) tidak diteruskan ke
        // monitor/proyektor, walaupun langganannya kelas/{sesi}/# cocok. Siaran tetap diteruskan.
        // Gagal tertutup: klien tanpa konteks juga tidak menerima perintah HP lain.
        // Temuan 2 review R-A/R-B: lapis kedua di belakang ACL subscribe, ID perangkat dan sesi
        // juga harus cocok dengan pemilik topik.
        if (t?.jenis === "perintah") {
          const ktx = this.konteks.get(client);
          if (ktx?.peran !== "perangkat" || ktx.perangkatId !== t.perangkat || ktx.sesiId !== t.sesi) return null;
        }
        // 3.7a: pesan keluar = satu pesan diteruskan ke satu pelanggan.
        if (t) hitungAman(() => this.penghitung.pesanKeluar(t.sesi));
        return paket;
      },
    });

    this.aedes.on("clientReady", (client) => {
      this.belumLogin.delete(client.conn);
      // Periksa ulang saat klien resmi siap (temuan tester 3.5): bila perangkat dikeluarkan atau
      // sesi berakhir di antara authenticate dan clientReady, klien belum ada di klienAktif
      // sehingga tidak ikut diputus. DB sudah diubah lebih dulu oleh rute dosen, jadi cek ini
      // menutup celah itu.
      const ktx = this.konteks.get(client);
      if (!ktx || !this.masihBerlaku(ktx)) {
        if (ktx) ktx.aktif = false;
        client.close();
        return;
      }
      const lama = this.klienAktif.get(client.id);
      if (lama && lama !== client) {
        const ktxLama = this.konteks.get(lama);
        if (ktxLama) ktxLama.aktif = false;
        lama.close();
      }
      this.klienAktif.set(client.id, client);
      // K5: status di DB ditentukan server. Koneksi baru = online, pelacakan seq dimulai ulang.
      if (ktx.peran === "perangkat") this.ingest.koneksiBaru({ sesiId: ktx.sesiId, perangkatId: ktx.perangkatId });
    });
    this.aedes.on("clientDisconnect", (client) => {
      const aktif = this.klienAktif.get(client.id);
      if (aktif === client) this.klienAktif.delete(client.id);
      else if (aktif !== undefined) return; // ID ini sudah dipegang koneksi lain yang hidup
      const ktx = this.konteks.get(client);
      if (ktx?.peran !== "perangkat") return;
      const id = { sesiId: ktx.sesiId, perangkatId: ktx.perangkatId };
      if (this.digantikan.has(client)) {
        // Koneksi yang digantikan tidak langsung membuat offline (tanpa kedipan palsu). Tetapi
        // bila koneksi pengganti tidak siap dalam batas waktu CONNECT, status jadi offline (T5).
        this.tunda(() => {
          if (!this.klienAktif.has(client.id)) this.ingest.koneksiPutus(id);
        }, this.batasWaktuConnectMs);
        return;
      }
      // Koneksi baru yang putus sebelum clientReady (aktif === undefined) juga membuat offline.
      this.ingest.koneksiPutus(id);
    });
    // Galat koneksi (paket rusak, ditolak ACL, dll.) sudah ditangani Aedes dengan menutup
    // koneksi. Didengarkan supaya tidak menjadi galat tak tertangani.
    this.aedes.on("clientError", () => {});
    this.aedes.on("connectionError", () => {});
    // Galat internal broker (mis. persistence) tanpa pendengar akan mematikan proses Node.
    // Cukup dicatat ke log (review 3.5 R2).
    // Tipe Aedes tidak mencantumkan event "error", padahal Aedes adalah EventEmitter biasa.
    (this.aedes as EventEmitter).on("error", (galat: unknown) => {
      this.log?.error({ err: galat }, "galat broker MQTT");
    });
  }

  /** Pasang ke aplikasi Fastify: upgrade WebSocket, nyalakan broker, matikan saat tutup. */
  pasang(app: FastifyInstance): void {
    this.log = app.log;
    app.server.on("upgrade", (req: IncomingMessage, soket: Duplex, kepala: Buffer) =>
      this.tanganiUpgrade(req, soket, kepala),
    );
    app.addHook("onReady", async () => {
      // T6: saat menyala belum ada koneksi MQTT; status "online" sisa proses lama (crash) dibuang.
      this.opsi.repo.offlinkanSemua();
      // K6: tantangan "berjalan" sisa proses lama tidak dipulihkan; dicatat batal.
      this.opsi.repo.batalkanTantanganBerjalan(this.opsi.jam());
      await this.aedes.listen();
      this.ingest.mulai();
      // D6: total langkah/lompatan sesi aktif dipulihkan dari DB, lalu siaran statistik dimulai.
      this.agregator.pulihkan();
      this.agregator.mulai();
      const pembersih = setInterval(() => this.bersihkanBerkala(), 60_000);
      pembersih.unref();
      this.pembersih = pembersih;
    });
    // preClose berjalan SEBELUM server HTTP ditutup. server.close() menunggu semua soket,
    // termasuk WebSocket MQTT, jadi klien harus diputus lebih dulu; kalau tidak, app.close()
    // menggantung selama masih ada HP tersambung (temuan tester 3.5).
    app.addHook("preClose", async () => {
      await this.tutup();
    });
  }

  /** Jumlah klien MQTT yang sedang tersambung (untuk tes dan metrik). */
  get jumlahKlien(): number {
    return this.klienAktif.size;
  }

  /** Jumlah klien tersambung (HP + monitor) di satu sesi, untuk metrik l4.subscribers (3.7b). */
  jumlahKlienSesi(sesiId: string): number {
    let n = 0;
    for (const client of this.klienAktif.values()) if (this.konteks.get(client)?.sesiId === sesiId) n++;
    return n;
  }

  /** Jumlah soket WebSocket MQTT yang terbuka, login maupun belum (untuk tes dan metrik). */
  get jumlahSoket(): number {
    return this.soket.size;
  }

  /** Jumlah soket yang belum menyelesaikan login (untuk tes dan metrik). */
  get jumlahBelumLogin(): number {
    return this.belumLogin.size;
  }

  /**
   * Perangkat dikeluarkan dosen (token sudah dicabut di DB oleh pemanggil): kirim perintah
   * "dikeluarkan", lalu putuskan koneksinya setelah jeda singkat.
   */
  keluarkanPerangkat(sesiId: string, perangkatId: string): void {
    // Review 3.8d (Rendah 1): tiap langkah berdiri sendiri, jadi galat satu langkah tidak
    // melewatkan langkah lain. Galat pertama dilempar lagi setelah klien diputus.
    let galatPertama: unknown;
    const jalankan = (langkah: () => void) => {
      try {
        langkah();
      } catch (galat) {
        galatPertama ??= galat;
      }
    };
    try {
      jalankan(() => {
        const perintah: Perintah = { v: VERSI_SKEMA, id: buatIdPendek(), ts: this.opsi.jam(), type: "dikeluarkan" };
        this.terbitkan(topikPerangkat(sesiId, perangkatId, "perintah"), perintah, 1);
      });
      jalankan(() => this.ingest.lupakanPerangkat(perangkatId));
      // S2: progres tantangan dibuang dan telemetri yang masih dalam perjalanan diabaikan.
      jalankan(() => this.tantangan.lupakanPerangkat(sesiId, perangkatId));
      if (galatPertama !== undefined) throw galatPertama;
    } finally {
      // 3.8d: koneksi tetap diputus walaupun langkah di atas gagal; token sudah dicabut di DB,
      // jadi HP yang masih tersambung tidak boleh tertinggal.
      const client = this.klienAktif.get(perangkatId);
      if (client) {
        const ktx = this.konteks.get(client);
        if (ktx) ktx.aktif = false; // publish (termasuk Last Will) setelah ini ditolak
        this.tundaPutus([client]);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Perangkat virtual (tugas 3.9b, T10)
  //
  //   penggerak (Fase 4) ──► terbitkanVirtual ──► cek: virtual aktif milik sesi aktif?
  //     ──► ≤ 1 KB ──► ingest.terima (ember, zod, K3, seq; sama dengan HP) ──► lolosIngest
  //     ──► antrean terbit (QoS 0) ──► authorizeForward (TIDAK dilonggarkan) ──► proyektor
  //
  // Identitas berasal dari pemanggil di dalam server, tetapi tetap dicek ke DB tiap pesan:
  // perangkat yang dihapus atau sesi yang berakhir langsung berhenti terbit.

  /**
   * Apakah ID ini perangkat virtual yang belum dicabut, milik sesi aktif `sesiId`? Galat DB
   * (mis. DB sudah ditutup saat server berhenti) tidak dilempar: hasilnya "galat" (review 3.9b, temuan 2).
   */
  private cekVirtual(sesiId: string, perangkatId: string): "sah" | "bukan" | "galat" {
    try {
      const p = this.opsi.repo.ambilPerangkat(perangkatId);
      if (!p || p.jenis !== "virtual" || p.sesi_id !== sesiId || p.dicabut_pada !== null) return "bukan";
      return this.opsi.repo.ambilSesi(sesiId)?.status === "aktif" ? "sah" : "bukan";
    } catch (galat) {
      this.peredamLogIngest.lapor("galat_ingest", galat);
      return "galat";
    }
  }

  /**
   * Perangkat virtual mulai/berhenti (dipanggil penggerak Fase 4): status di DB menjadi
   * online/offline, tanpa baris peristiwa per perangkat. ID yang bukan virtual aktif milik sesi
   * aktif ini dilewati, begitu juga ID yang gagal karena galat DB. Tidak pernah melempar.
   * Hasil: jumlah perangkat yang diproses.
   */
  virtualOnline(sesiId: string, ids: readonly string[]): number {
    let n = 0;
    for (const id of ids) {
      if (this.cekVirtual(sesiId, id) !== "sah") continue;
      try {
        this.ingest.koneksiBaru({ sesiId, perangkatId: id, virtual: true });
        n++;
      } catch (galat) {
        this.peredamLogIngest.lapor("galat_ingest", galat);
      }
    }
    return n;
  }

  virtualOffline(sesiId: string, ids: readonly string[]): number {
    let n = 0;
    for (const id of ids) {
      if (this.cekVirtual(sesiId, id) !== "sah") continue;
      try {
        this.ingest.koneksiPutus({ sesiId, perangkatId: id, virtual: true });
        n++;
      } catch (galat) {
        this.peredamLogIngest.lapor("galat_ingest", galat);
      }
    }
    return n;
  }

  /**
   * Telemetri satu perangkat virtual (T10). Melewati jalur ingest yang sama dengan HP; hanya
   * payload yang lolos yang didaftarkan ke lolosIngest lalu diterbitkan (QoS 0, tanpa retain).
   * Tidak pernah melempar: galat dikembalikan sebagai { ok: false, alasan }.
   */
  terbitkanVirtual(sesiId: string, perangkatId: string, telemetri: unknown): HasilVirtual {
    const cek = this.cekVirtual(sesiId, perangkatId);
    if (cek !== "sah") return { ok: false, alasan: cek === "galat" ? "galat" : "bukan_virtual" };
    let payload: Buffer;
    try {
      const teks = JSON.stringify(telemetri);
      if (typeof teks !== "string") return { ok: false, alasan: "json" };
      payload = Buffer.from(teks);
    } catch {
      return { ok: false, alasan: "json" };
    }
    // Batas yang sama dengan ACL HP (≤ 1 KB, B9), dicek sebelum ingest.
    if (payload.length > UKURAN_MAKS_PAYLOAD) return { ok: false, alasan: "ukuran" };
    hitungAman(() => this.penghitung.pesanMasuk(sesiId, payload.length));
    const mulai = performance.now();
    let h: ReturnType<LayananIngest["terima"]>;
    try {
      h = this.ingest.terima({ sesiId, perangkatId, virtual: true }, "telemetri", payload);
    } catch (galat) {
      // T9: gagal tertutup, seperti jalur HP.
      this.peredamLogIngest.lapor("galat_ingest", galat);
      return { ok: false, alasan: "galat" };
    }
    hitungAman(() => this.penghitung.waktuProses(sesiId, performance.now() - mulai));
    if (!h.ok) return { ok: false, alasan: h.alasan };
    // S-2 (C13): sama dengan jalur HP, proyektor menerima salinan dengan battery: null.
    const terusan = telemetriUntukPelanggan(payload);
    if (!terusan) return { ok: false, alasan: "galat" };
    this.lolosIngest.add(terusan);
    this.terbitkanPaket(topikPerangkat(sesiId, perangkatId, "telemetri"), terusan, 0, false);
    return { ok: true };
  }

  /**
   * Perangkat virtual dihapus dosen (tugas 3.9a; sudah dicabut di DB oleh pemanggil): keadaannya
   * di ingest dilupakan. Perangkat virtual tidak punya koneksi MQTT dan tidak ikut tantangan (K8).
   */
  lupakanVirtual(ids: readonly string[]): void {
    for (const id of ids) this.ingest.lupakanPerangkat(id);
  }

  /**
   * Sesi berakhir atau dihapus: siarkan "sesi_berakhir", hanguskan token monitor sesi itu,
   * lalu putuskan semua klien sesi setelah jeda singkat.
   */
  sesiBerakhir(sesiId: string): void {
    const siaran: Siaran = { v: VERSI_SKEMA, ts: this.opsi.jam(), type: "sesi_berakhir" };
    // Hapus pesan retained statistik/metrik (payload kosong + retain), supaya pelanggan baru
    // tidak menerima angka sesi lama (catatan B9 dari review 3.5). Dikirim SETELAH siaran selesai
    // diproses: publish QoS 0 pada tick yang sama membuat siaran QoS 1 hilang di monitor
    // (temuan tester 3.6).
    this.terbitkan(topikSesi(sesiId, "siaran"), siaran, 1, false, () => {
      for (const jenis of ["statistik", "metrik"] as const) {
        this.aedes.publish(
          { cmd: "publish", topic: topikSesi(sesiId, jenis), payload: Buffer.alloc(0), qos: 0, retain: true, dup: false },
          () => {},
        );
      }
    });
    this.opsi.tokenMonitor.hapusSesi(sesiId);
    // K6: tantangan berjalan menjadi batal (tanpa siaran sendiri; sesi_berakhir sudah cukup).
    // Bila sesi sudah dihapus, barisnya sudah ikut terhapus (CASCADE), jadi DB tidak ditulis.
    try {
      const batal = this.tantangan.selesaiSesi(sesiId);
      if (batal && this.opsi.repo.ambilSesi(sesiId)) this.simpanAkhir(batal);
    } catch (galat) {
      this.log?.error({ err: galat }, "batalkan tantangan saat sesi berakhir gagal");
    }
    // Antrean ditulis (atau dibuang bila sesi sudah dihapus), status perangkat menjadi offline.
    this.ingest.selesaiSesi(sesiId);
    const klien: Client[] = [];
    for (const client of this.klienAktif.values()) {
      const ktx = this.konteks.get(client);
      if (ktx?.sesiId === sesiId) {
        ktx.aktif = false;
        klien.push(client);
      }
    }
    this.tundaPutus(klien);
  }

  // -------------------------------------------------------------------------
  // Tantangan (tugas 3.8b)

  /**
   * Mulai tantangan di sesi aktif (rute dosen sudah memeriksa sesi dan body). Baris DB +
   * peristiwa ditulis dulu; bila gagal, tantangan di mesin dibatalkan lagi dan galat dilempar.
   * Berhasil → siaran tantangan_mulai (QoS 1).
   */
  mulaiTantangan(sesiId: string, m: { kind: JenisTantangan; target: number; durasiS: number }): HasilMulai {
    const hasil = this.tantangan.mulai(sesiId, {
      id: buatIdPendek(),
      kind: m.kind,
      target: m.target,
      durasiMs: m.durasiS * 1000,
      onlineAwal: this.opsi.repo.hitungOnline(sesiId, "hp"),
    });
    if (!hasil.ok) return hasil;
    const t = hasil.tantangan;
    try {
      this.opsi.repo.buatTantangan({
        id: t.id,
        sesi_id: sesiId,
        jenis: t.kind,
        target: t.target,
        mulai_pada: t.mulaiPada,
        berakhir_pada: t.endsAt,
      });
    } catch (galat) {
      this.tantangan.batal(sesiId);
      throw galat;
    }
    const siaran: Siaran = {
      v: VERSI_SKEMA,
      ts: t.mulaiPada,
      type: "tantangan_mulai",
      challenge: { id: t.id, kind: t.kind, target: t.target, ends_at: t.endsAt },
    };
    // R-4: tantangan sudah tercatat di DB dan mesin; galat publish tidak boleh membuat rute
    // menjawab 500 untuk tantangan yang sebenarnya sudah berjalan.
    this.terbitkanAman(topikSesi(sesiId, "siaran"), siaran, "siaran tantangan_mulai gagal");
    return hasil;
  }

  /** Batalkan tantangan berjalan (dosen): DB + siaran tantangan_selesai. false bila tidak ada. */
  batalTantangan(sesiId: string): boolean {
    const batal = this.tantangan.batal(sesiId);
    if (!batal) return false;
    this.jalankanAksi([{ jenis: "berakhir", sesiId, ...batal }]);
    return true;
  }

  /**
   * Kait ingest: telemetri sah dan baru. Hanya HP asli yang belum dicabut dan memang milik sesi
   * koneksinya yang dihitung (K8, S2, S3). Identitas `p` berasal dari koneksi, bukan isi pesan.
   */
  private telemetriTantangan(p: IdentitasPerangkat, angka: { langkah: number; lompatan: number }): void {
    const aktif = this.tantangan.aktif(p.sesiId);
    if (!aktif || aktif.kind === "semua_diam") return;
    const perangkat = this.opsi.repo.ambilPerangkat(p.perangkatId);
    if (!perangkat || perangkat.jenis !== "hp" || perangkat.dicabut_pada !== null || perangkat.sesi_id !== p.sesiId) {
      return;
    }
    const aksi = this.tantangan.telemetri(p.sesiId, p.perangkatId, angka);
    if (aksi.length > 0) this.jalankanAksi(aksi);
  }

  /**
   * Menjalankan aksi mesin. Pesan ke HP dikirim lebih dulu; galat DB hanya dicatat ke log,
   * supaya HP tetap menerima hasilnya. Sebaliknya galat publish juga hanya dicatat, supaya
   * DB tetap ditulis dan aksi berikutnya tetap dijalankan (review 3.8b, R-4).
   */
  private jalankanAksi(aksi: readonly Aksi[]): void {
    for (const a of aksi) {
      if (a.jenis === "hp_selesai") {
        const perintah: Perintah = {
          v: VERSI_SKEMA,
          id: buatIdPendek(),
          ts: a.waktu,
          type: "tantangan_selesai",
          challenge_id: a.tantanganId,
          rank: a.rank,
        };
        this.terbitkanAman(
          topikPerangkat(a.sesiId, a.perangkatId, "perintah"),
          perintah,
          "perintah tantangan_selesai gagal",
        );
        try {
          this.opsi.repo.simpanHasilTantangan(a.tantanganId, {
            perangkat_id: a.perangkatId,
            progres: a.progres,
            selesai_pada: a.waktu,
            peringkat: a.rank,
          });
        } catch (galat) {
          this.log?.error({ err: galat }, "simpan hasil tantangan gagal");
        }
      } else {
        const siaran: Siaran = { v: VERSI_SKEMA, ts: a.waktu, type: "tantangan_selesai", challenge_id: a.tantangan.id };
        if (a.success !== undefined) siaran.success = a.success;
        this.terbitkanAman(topikSesi(a.sesiId, "siaran"), siaran, "siaran tantangan_selesai gagal");
        try {
          this.simpanAkhir(a);
        } catch (galat) {
          this.log?.error({ err: galat }, "simpan akhir tantangan gagal");
        }
      }
    }
  }

  /** K6: status + hasil semua HP (yang belum dicabut, S2) + peristiwa dalam satu transaksi. */
  private simpanAkhir(b: TantanganBerakhir): void {
    this.opsi.repo.akhiriTantangan(
      b.tantangan.id,
      { status: b.status, berhasil: b.success ?? null, waktu: b.waktu },
      b.hasil.map((h) => ({
        perangkat_id: h.perangkatId,
        progres: h.progres,
        selesai_pada: h.selesaiPada,
        peringkat: h.rank,
      })),
    );
  }

  /**
   * Publish dari server (tidak melewati ACL).
   * R1 (review 3.7c): pesan retained SELALU QoS 0. Aedes mengirim retained ke pelanggan baru dengan
   * QoS yang tersimpan (bukan QoS langganan untuk filter `#`), jadi retained QoS 1 akan membuat
   * monitor membalas PUBACK lagi dan melemahkan D5.
   */
  terbitkan(
    topik: string,
    isi: unknown,
    qos: 0 | 1,
    retain = false,
    selesai: (galat?: Error) => void = (galat) => {
      if (galat) this.log?.error({ err: galat }, "publish server gagal");
    },
  ): void {
    // Isi diubah ke JSON sekarang, jadi galat bentuk isi tetap dilempar ke pemanggil.
    this.terbitkanPaket(topik, Buffer.from(JSON.stringify(isi)), qos, retain, selesai);
  }

  /**
   * Seperti terbitkan, tetapi dengan payload yang sudah jadi. Buffer yang SAMA diteruskan ke
   * Aedes, jadi payload yang didaftarkan di lolosIngest tetap dikenali authorizeForward (3.9b).
   */
  private terbitkanPaket(
    topik: string,
    payload: Buffer,
    qos: 0 | 1,
    retain: boolean,
    selesai: (galat?: Error) => void = (galat) => {
      if (galat) this.log?.error({ err: galat }, "publish server gagal");
    },
  ): void {
    const paket = {
      cmd: "publish" as const,
      topic: topik,
      payload,
      qos: retain ? 0 : qos,
      retain,
      dup: false,
    };
    this.antreanTerbit.push((lepas) => {
      let sudah = false;
      const akhiri = (galat?: Error) => {
        if (sudah) return;
        sudah = true;
        try {
          selesai(galat);
        } catch (g) {
          // Callback pemanggil dijalankan dari callback Aedes/setImmediate: galatnya tidak boleh
          // mematikan proses (review antrean terbit, temuan 3).
          this.log?.error({ err: g }, "callback publish server gagal");
        } finally {
          lepas();
        }
      };
      try {
        this.aedes.publish(paket, (galat) => akhiri(galat ?? undefined));
      } catch (galat) {
        akhiri(galat instanceof Error ? galat : new Error(String(galat)));
      }
    });
    this.kurasAntreanTerbit();
  }

  /**
   * Antrean terbit server (temuan 1 review R-A/R-B, keputusan lead 07-12-2026).
   *
   * Aedes memberi nomor urut saat publish dipanggil, tetapi paket QoS 1 baru diteruskan setelah
   * satu langkah async (enqueueOffline), sedangkan paket berikutnya bisa diteruskan lebih dulu.
   * Fitur dedupe Aedes lalu membuang paket bernomor lebih kecil untuk klien yang sudah menerima
   * paket bernomor lebih besar: siaran tantangan_selesai hilang bila statistik terbit di tick
   * yang sama.
   *
   * Karena itu publish berikutnya baru dimulai setelah publish sebelumnya selesai ATAU setelah
   * setImmediate, mana yang lebih dulu. Persistence memori Aedes hanya memakai promise/nextTick,
   * jadi paket sudah diteruskan sebelum setImmediate. Antrean tidak menunggu tulisan ke soket,
   * sehingga HP yang lambat (menunggu drain hingga 60 dtk) tidak menahan publish lain.
   */
  private readonly antreanTerbit: Array<(lepas: () => void) => void> = [];
  private terbitDitahan = false;
  private mengurasAntrean = false;

  private kurasAntreanTerbit(): void {
    if (this.mengurasAntrean) return; // dipanggil ulang dari dalam: putaran di bawah melanjutkan
    this.mengurasAntrean = true;
    try {
      while (!this.terbitDitahan && this.antreanTerbit.length > 0) {
        const kerja = this.antreanTerbit.shift()!;
        this.terbitDitahan = true;
        let dilepas = false;
        const lepas = () => {
          if (dilepas) return;
          dilepas = true;
          this.terbitDitahan = false;
          this.kurasAntreanTerbit();
        };
        setImmediate(lepas);
        kerja(lepas);
      }
    } finally {
      this.mengurasAntrean = false;
    }
  }

  /**
   * terbitkan QoS 1 yang tidak pernah melempar: galat hanya dicatat ke log (R-4). Galat yang
   * dilaporkan Aedes belakangan lewat callback juga dicatat (keputusan lead P4, 3.8c).
   */
  private terbitkanAman(topik: string, isi: unknown, pesanLog: string): void {
    try {
      this.terbitkan(topik, isi, 1, false, (galat) => {
        if (galat) this.log?.error({ err: galat }, pesanLog);
      });
    } catch (galat) {
      this.log?.error({ err: galat }, pesanLog);
    }
  }

  // -------------------------------------------------------------------------
  // Perintah dosen (tugas 3.8c, K9, keputusan lead P1)

  /**
   * Kirim perintah dosen. Rute sudah memeriksa sesi aktif, bentuk body, laju (K10), dan bahwa
   * tujuan tunggal adalah HP asli sesi ini yang belum dikeluarkan. Hasil: jumlah pesan MQTT.
   *
   *   pesan  ke "semua"  → 1 siaran `pengumuman` ke kelas/{sesi}/siaran     (broadcast)
   *   getar/warna "semua" → 1 perintah per HP aktif (juga yang offline)     (unicast × N)
   *   apa pun ke satu HP → 1 perintah ke kelas/{sesi}/perangkat/{id}/perintah
   */
  kirimPerintah(sesiId: string, p: PerintahDosen): number {
    const { to, ...isi } = p;
    const ts = this.opsi.jam();
    if (to === "semua" && isi.type === "pesan") {
      const siaran: Siaran = { v: VERSI_SKEMA, ts, type: "pengumuman", text: isi.text };
      this.terbitkanAman(topikSesi(sesiId, "siaran"), siaran, "siaran pengumuman gagal");
      return 1;
    }
    const tujuan =
      to === "semua"
        ? this.opsi.repo
            .daftarPerangkatSesi(sesiId)
            .filter((d) => d.jenis === "hp" && d.dicabut_pada === null)
            .map((d) => d.id)
        : [to];
    for (const id of tujuan) {
      // Tiap pesan punya id sendiri, supaya HP bisa mengenali pesan ganda (QoS 1).
      const perintah: Perintah = { v: VERSI_SKEMA, id: buatIdPendek(), ts, ...isi };
      this.terbitkanAman(topikPerangkat(sesiId, id, "perintah"), perintah, "perintah dosen gagal");
    }
    return tujuan.length;
  }

  /**
   * Ganti nama oleh dosen (tugas 3.8d, K12): beri tahu HP itu lewat perintah `nama_diganti`
   * (QoS 1). Galat publish hanya dicatat; nama di DB dan leaderboard sudah berubah.
   */
  kirimNamaDiganti(sesiId: string, perangkatId: string, nickname: string): void {
    const perintah: Perintah = { v: VERSI_SKEMA, id: buatIdPendek(), ts: this.opsi.jam(), type: "nama_diganti", nickname };
    this.terbitkanAman(topikPerangkat(sesiId, perangkatId, "perintah"), perintah, "perintah nama_diganti gagal");
  }

  // -------------------------------------------------------------------------

  /** Identitas klien dari username/password, atau null. Urutan cek: B2 + review 3.3 I2. */
  private autentikasi(username: string | undefined, password: Buffer | undefined): KonteksKlien | null {
    if (typeof username !== "string" || !password) return null;
    // Token berbentuk 64 hex; Buffer yang bukan UTF-8 sah akan gagal di bentukTokenSah.
    const token = password.length === 64 ? password.toString("utf8") : null;

    const perangkat = this.opsi.repo.ambilPerangkat(username);
    if (perangkat) {
      const ktx: KonteksKlien = {
        peran: "perangkat",
        sesiId: perangkat.sesi_id,
        perangkatId: perangkat.id,
        aktif: true,
      };
      if (perangkat.dicabut_pada !== null) return this.tolakAuth(ktx, "dicabut");
      if (this.opsi.repo.ambilSesi(perangkat.sesi_id)?.status !== "aktif") {
        return this.tolakAuth(ktx, "sesi_tidak_aktif");
      }
      // 3.9a: perangkat virtual hidup di dalam server dan tidak pernah login lewat MQTT. token_hash
      // miliknya memang bukan hash sah, tetapi penolakan ini tidak bergantung pada itu.
      if (perangkat.jenis !== "hp") return this.tolakAuth(ktx, "virtual");
      if (!cocokToken(token, perangkat.token_hash)) return this.tolakAuth(ktx, "token_salah");
      return ktx;
    }

    if (this.opsi.tokenMonitor.dikenal(username)) {
      const sesiId = this.opsi.tokenMonitor.periksa(username, token);
      if (!sesiId || this.opsi.repo.ambilSesi(sesiId)?.status !== "aktif") return null;
      return { peran: "monitor", sesiId, monitorId: username, aktif: true };
    }
    return null;
  }

  /** Apakah identitas klien masih sah menurut DB (sesi aktif, perangkat belum dicabut)? */
  private masihBerlaku(ktx: KonteksKlien): boolean {
    if (!ktx.aktif) return false;
    if (this.opsi.repo.ambilSesi(ktx.sesiId)?.status !== "aktif") return false;
    if (ktx.peran === "perangkat") {
      const p = this.opsi.repo.ambilPerangkat(ktx.perangkatId);
      return p !== undefined && p.dicabut_pada === null;
    }
    return true;
  }

  /**
   * Catat tolak_auth paling banyak 1× per menit per perangkat per alasan (review 3.5 S2):
   * HP yang dikeluarkan biasanya terus mencoba menyambung ulang tiap detik, dan tanpa batas ini
   * tabel peristiwa (yang tampil di proyektor) dibanjiri ±3.600 baris per jam per HP.
   */
  private tolakAuth(ktx: KonteksKlien, alasan: string): null {
    const kunci = `${ktx.peran === "perangkat" ? ktx.perangkatId : ktx.monitorId}:${alasan}`;
    this.peredamAuth.lapor(kunci, { ktx, alasan });
    return null;
  }

  /**
   * Pembersih berkala (tiap 60 detik; publik supaya bisa dites). Hitungan tolak_auth yang masih
   * tertunda ditulis dulu sebagai satu baris, lalu entrinya dihapus (review akhir 3.5, R-3).
   */
  bersihkanBerkala(): void {
    this.emberIp.bersihkan();
    this.opsi.tokenMonitor.bersihkan();
    this.peredamAuth.bersihkan();
    this.peredamLogIngest.bersihkan();
    this.peredamLogTantangan.bersihkan();
    this.ingest.bersihkan();
  }

  private catatTolak(
    ktx: KonteksKlien,
    jenis: "tolak_acl" | "tolak_auth",
    alasan: string,
    tambahan: Record<string, number> = {},
  ): void {
    try {
      this.opsi.repo.catatPeristiwa({
        sesi_id: ktx.sesiId,
        perangkat_id: ktx.peran === "perangkat" ? ktx.perangkatId : null,
        waktu: this.opsi.jam(),
        jenis,
        detail: { alasan, ...tambahan },
      });
    } catch {
      // Sesi bisa saja baru dihapus; mencatat peristiwa tidak boleh menggagalkan broker.
    }
  }

  private tundaPutus(klien: Client[]): void {
    if (klien.length === 0) return;
    this.tunda(() => {
      for (const c of klien) c.close();
    }, this.jedaPutusMs);
  }

  /** setTimeout yang dicatat, supaya dibatalkan saat server ditutup. */
  private tunda(fn: () => void, ms: number): void {
    const t = setTimeout(() => {
      this.timer.delete(t);
      fn();
    }, ms);
    t.unref();
    this.timer.add(t);
  }

  private tanganiUpgrade(req: IncomingMessage, soket: Duplex, kepala: Buffer): void {
    const tolak = (kode: number, teks: string) => {
      soket.end(`HTTP/1.1 ${kode} ${teks}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
      soket.destroy();
    };
    // Path harus persis /mqtt (tanpa query); upgrade lain tidak dilayani.
    if (req.url !== PATH_MQTT) return tolak(404, "Not Found");
    const ip = kunciLajuIp(ipKlien(req.socket.remoteAddress, req.headers));
    if (!this.emberIp.ambil(ip).boleh) return tolak(429, "Too Many Requests");
    if (this.soket.size >= this.maksKoneksi) return tolak(503, "Service Unavailable");

    this.wss.handleUpgrade(req, soket, kepala, (ws) => {
      // Koneksi yang belum login dibatasi tersendiri (review 3.5 S1). Bila penuh, koneksi belum-login
      // yang PALING LAMA digusur, bukan koneksi baru yang ditolak (review ulang 3.5 S-A): HP sah
      // menyelesaikan CONNECT dalam < 1 detik, jadi soket penyerang yang menggantung selalu
      // tergusur lebih dulu. Set JavaScript menyimpan urutan masuk, jadi elemen pertama adalah
      // yang tertua. Penggusuran dilakukan DI SINI, setelah upgrade sah diterima ws, supaya
      // permintaan upgrade yang rusak (ditolak ws) tidak bisa menggusur siapa pun (review akhir 3.5, R-1).
      if (this.belumLogin.size >= MAKS_BELUM_LOGIN) {
        const tertua = this.belumLogin.values().next().value;
        if (tertua) {
          this.belumLogin.delete(tertua);
          tertua.destroy();
        }
      }

      const aliran = createWebSocketStream(ws);
      // Arah masuk lewat penjaga ukuran paket (T1); arah keluar langsung ke WebSocket.
      // U3: ember paket per koneksi (semua jenis paket) memakai jam server yang sama.
      const penjaga = new PenjagaPaketMqtt(undefined, { jam: this.opsi.jam });
      aliran.pipe(penjaga);
      // Tipe @types/node untuk Duplex.from({readable, writable}) hanya mengenal web stream,
      // padahal Node juga menerima stream Node biasa (dokumentasi stream.Duplex.from).
      const koneksi = Duplex.from({ readable: penjaga, writable: aliran } as unknown as Parameters<
        typeof Duplex.from
      >[0]);

      this.soket.add(aliran);
      this.belumLogin.add(koneksi);
      let sudahLepas = false;
      const lepas = () => {
        if (sudahLepas) return;
        sudahLepas = true;
        this.soket.delete(aliran);
        this.belumLogin.delete(koneksi);
        aliran.destroy();
        penjaga.destroy();
        koneksi.destroy();
      };
      aliran.on("close", lepas);
      aliran.on("error", lepas);
      penjaga.on("error", lepas); // paket terlalu besar / panjang rusak / banjir paket (U3) → putus
      koneksi.on("close", lepas);
      koneksi.on("error", lepas);
      this.aedes.handle(koneksi, req);
    });
  }

  private async tutup(): Promise<void> {
    if (this.pembersih) clearInterval(this.pembersih);
    this.agregator.berhenti();
    for (const t of this.timer) clearTimeout(t);
    this.timer.clear();
    for (const s of this.soket) s.destroy();
    await new Promise<void>((selesai) => this.aedes.close(() => selesai()));
    // Publish yang masih antre tidak dikirim ke broker yang sudah ditutup.
    this.antreanTerbit.length = 0;
    await new Promise<void>((selesai) => this.wss.close(() => selesai()));
    // Sisa antrean ingest ditulis sebelum database ditutup pemanggil.
    this.ingest.berhenti();
    this.emberIp.bersihkan();
  }
}
