/**
 * Broker MQTT (L2) tertanam di proses server: Aedes lewat WebSocket di path /mqtt (ADR-004).
 *
 *   HP/proyektor ──upgrade /mqtt──► [batas koneksi per IP + total] ──► ws (maxPayload 4 KB)
 *       ──► Aedes: preConnect (bentuk CONNECT) ──► authenticate (token) ──► terhubung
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
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { Aedes, type Client } from "aedes";
import type { FastifyInstance } from "fastify";
import { createWebSocketStream, WebSocketServer } from "ws";
import { topikPerangkat, topikSesi, VERSI_SKEMA, type Perintah, type Siaran } from "@iot/shared";
import type { Repositori } from "../db/repositori.js";
import { buatIdPendek } from "../keamanan/acak.js";
import { ipKlien, kunciLajuIp } from "../keamanan/ip-klien.js";
import { EmberToken } from "../keamanan/pembatas-laju.js";
import type { DaftarTokenMonitor } from "../keamanan/token-monitor.js";
import { cocokToken } from "../keamanan/token.js";
import { cekConnect, cekPublish, cekSubscribe, type KonteksKlien } from "./acl.js";

/** Path WebSocket MQTT (sama dengan mqtt_path di jawaban join). */
export const PATH_MQTT = "/mqtt";
/** Batas satu pesan WebSocket (B9). Payload MQTT sendiri dibatasi 1 KB oleh acl.ts. */
export const MAKS_PAYLOAD_WS = 4 * 1024;
/** Ember upgrade WebSocket per IP: 30, isi ulang 1/detik (keputusan lead 3.5). */
export const BATAS_KONEKSI_IP = { kapasitas: 30, isiPerDetik: 1 };
/** Paling banyak 300 koneksi WebSocket sekaligus (keputusan lead 3.5). */
export const MAKS_KONEKSI = 300;
/** Jeda sebelum memutus klien, supaya pesan "dikeluarkan"/"sesi_berakhir" (QoS 1) sempat sampai. */
export const JEDA_PUTUS_MS = 2000;

export interface OpsiMqtt {
  repo: Repositori;
  jam: () => number;
  tokenMonitor: DaftarTokenMonitor;
  /** bawaan JEDA_PUTUS_MS; tes memakai nilai kecil */
  jedaPutusMs?: number;
}

const galatAuth = (): Error & { returnCode: 5 } =>
  Object.assign(new Error("tidak berwenang"), { returnCode: 5 as const });

/**
 * Layanan MQTT: dibuat sinkron, broker dinyalakan di hook onReady Fastify, dimatikan di onClose.
 */
export class LayananMqtt {
  readonly aedes: Aedes;
  private readonly konteks = new WeakMap<Client, KonteksKlien>();
  /** klien yang sedang tersambung per ID perangkat/monitor (untuk memutus) */
  private readonly klienAktif = new Map<string, Client>();
  private readonly soket = new Set<Duplex>();
  private readonly timer = new Set<NodeJS.Timeout>();
  private readonly emberIp: EmberToken;
  private readonly wss: WebSocketServer;
  private readonly jedaPutusMs: number;
  private pembersih: NodeJS.Timeout | null = null;

  constructor(private readonly opsi: OpsiMqtt) {
    this.jedaPutusMs = opsi.jedaPutusMs ?? JEDA_PUTUS_MS;
    this.emberIp = new EmberToken({ ...BATAS_KONEKSI_IP, jam: opsi.jam });
    this.wss = new WebSocketServer({ noServer: true, maxPayload: MAKS_PAYLOAD_WS });
    this.aedes = new Aedes({
      keepaliveLimit: 120,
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
        // false = koneksi ditutup tanpa CONNACK sukses.
        selesai(null, alasan === null);
      },
      authenticate: (client, username, password, selesai) => {
        const ktx = this.autentikasi(username, password);
        if (!ktx) return selesai(galatAuth(), false);
        this.konteks.set(client, ktx);
        selesai(null, true);
      },
      authorizePublish: (client, paket, selesai) => {
        if (!client) return selesai(null); // publish internal server
        const ktx = this.konteks.get(client);
        const hasil = ktx ? cekPublish(ktx, paket) : ({ ok: false, alasan: "tidak_aktif" } as const);
        if (hasil.ok) return selesai(null);
        if (ktx) this.catatTolak(ktx, "tolak_acl", hasil.alasan);
        // Galat → Aedes memutus klien (MQTT 3.1.1 tidak punya kode tolak untuk PUBLISH).
        selesai(new Error("publish ditolak"));
      },
      authorizeSubscribe: (client, langganan, selesai) => {
        const ktx = this.konteks.get(client);
        const hasil = ktx ? cekSubscribe(ktx, langganan.topic, langganan.qos) : null;
        if (!hasil?.ok) return selesai(null, null); // granted 0x80, klien tidak diputus
        selesai(null, { ...langganan, qos: hasil.qos });
      },
    });

    this.aedes.on("clientReady", (client) => {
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
      if (lama && lama !== client) lama.close();
      this.klienAktif.set(client.id, client);
    });
    this.aedes.on("clientDisconnect", (client) => {
      if (this.klienAktif.get(client.id) === client) this.klienAktif.delete(client.id);
    });
    // Galat koneksi (paket rusak, ditolak ACL, dll.) sudah ditangani Aedes dengan menutup
    // koneksi. Didengarkan supaya tidak menjadi galat tak tertangani.
    this.aedes.on("clientError", () => {});
    this.aedes.on("connectionError", () => {});
  }

  /** Pasang ke aplikasi Fastify: upgrade WebSocket, nyalakan broker, matikan saat tutup. */
  pasang(app: FastifyInstance): void {
    app.server.on("upgrade", (req: IncomingMessage, soket: Duplex, kepala: Buffer) =>
      this.tanganiUpgrade(req, soket, kepala),
    );
    app.addHook("onReady", async () => {
      await this.aedes.listen();
      const pembersih = setInterval(() => {
        this.emberIp.bersihkan();
        this.opsi.tokenMonitor.bersihkan();
      }, 60_000);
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

  /**
   * Perangkat dikeluarkan dosen (token sudah dicabut di DB oleh pemanggil): kirim perintah
   * "dikeluarkan", lalu putuskan koneksinya setelah jeda singkat.
   */
  keluarkanPerangkat(sesiId: string, perangkatId: string): void {
    const perintah: Perintah = { v: VERSI_SKEMA, id: buatIdPendek(), ts: this.opsi.jam(), type: "dikeluarkan" };
    this.terbitkan(topikPerangkat(sesiId, perangkatId, "perintah"), perintah, 1);
    const client = this.klienAktif.get(perangkatId);
    if (!client) return;
    const ktx = this.konteks.get(client);
    if (ktx) ktx.aktif = false; // publish (termasuk Last Will) setelah ini ditolak
    this.tundaPutus([client]);
  }

  /**
   * Sesi berakhir atau dihapus: siarkan "sesi_berakhir", hanguskan token monitor sesi itu,
   * lalu putuskan semua klien sesi setelah jeda singkat.
   */
  sesiBerakhir(sesiId: string): void {
    const siaran: Siaran = { v: VERSI_SKEMA, ts: this.opsi.jam(), type: "sesi_berakhir" };
    this.terbitkan(topikSesi(sesiId, "siaran"), siaran, 1);
    this.opsi.tokenMonitor.hapusSesi(sesiId);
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

  /** Publish dari server (tidak melewati ACL). */
  terbitkan(topik: string, isi: unknown, qos: 0 | 1, retain = false): void {
    this.aedes.publish(
      { cmd: "publish", topic: topik, payload: Buffer.from(JSON.stringify(isi)), qos, retain, dup: false },
      () => {},
    );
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

  private tolakAuth(ktx: KonteksKlien, alasan: string): null {
    this.catatTolak(ktx, "tolak_auth", alasan);
    return null;
  }

  private catatTolak(ktx: KonteksKlien, jenis: "tolak_acl" | "tolak_auth", alasan: string): void {
    try {
      this.opsi.repo.catatPeristiwa({
        sesi_id: ktx.sesiId,
        perangkat_id: ktx.peran === "perangkat" ? ktx.perangkatId : null,
        waktu: this.opsi.jam(),
        jenis,
        detail: { alasan },
      });
    } catch {
      // Sesi bisa saja baru dihapus; mencatat peristiwa tidak boleh menggagalkan broker.
    }
  }

  private tundaPutus(klien: Client[]): void {
    if (klien.length === 0) return;
    const t = setTimeout(() => {
      this.timer.delete(t);
      for (const c of klien) c.close();
    }, this.jedaPutusMs);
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
    if (this.soket.size >= MAKS_KONEKSI) return tolak(503, "Service Unavailable");

    this.wss.handleUpgrade(req, soket, kepala, (ws) => {
      const aliran = createWebSocketStream(ws);
      this.soket.add(aliran);
      const lepas = () => this.soket.delete(aliran);
      aliran.on("close", lepas);
      aliran.on("error", () => {
        lepas();
        aliran.destroy();
      });
      this.aedes.handle(aliran, req);
    });
  }

  private async tutup(): Promise<void> {
    if (this.pembersih) clearInterval(this.pembersih);
    for (const t of this.timer) clearTimeout(t);
    this.timer.clear();
    for (const s of this.soket) s.destroy();
    await new Promise<void>((selesai) => this.aedes.close(() => selesai()));
    await new Promise<void>((selesai) => this.wss.close(() => selesai()));
    this.emberIp.bersihkan();
  }
}
