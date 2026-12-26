/**
 * Klien MQTT aplikasi HP: sambung, sambung ulang, status, antrean, dan pesan masuk.
 * Juga dipakai tes broker asli di apps/server, jadi tidak boleh bergantung pada DOM.
 *
 * Tiap percobaan memakai klien mqtt.js BARU. Sambung ulang, langganan ulang, dan antrean bawaan
 * pustaka dimatikan, supaya tidak ada pesan lama yang terkirim tanpa sepengetahuan modul ini.
 */
import mqtt, { type IClientOptions, type MqttClient } from "mqtt";
import {
  ATURAN_TOPIK,
  topikPerangkat,
  topikSesi,
  VERSI_SKEMA,
  type Status,
  type Telemetri,
} from "@iot/shared";
import { Antrean } from "./antrean.js";
import { keputusanConnack } from "./connack.js";
import { JEDA_STABIL_MS, jedaSambungUlang } from "./jeda.js";
import { uraiPesan, type PesanMasuk } from "./pesan-masuk.js";

const KEEPALIVE_S = 30;
const BATAS_SAMBUNG_MS = 10_000;
/**
 * Jarak antar jendela saat mengirim antrean. Di peramban, mqtt.js menggabungkan publish dalam satu
 * putaran menjadi satu pesan WebSocket; lebih dari 4 KB membuat server memutus koneksi.
 */
export const JEDA_KURAS_MS = 50;

export type KeadaanKoneksi = "menyambung" | "terhubung" | "terputus";
export type AlasanSelesai = "dikeluarkan" | "sesi_berakhir" | "tidak_berlaku" | "rusak";
/** "latar" = tidak mengirim sensor (penonton, halaman tersembunyi, atau sebelum tahap 5.4). */
export type KeadaanHp = "online" | "latar";

export interface OpsiKlien {
  url: string;
  sesiId: string;
  deviceId: string;
  token: string;
  selisihJamMs: number;
  jam?: () => number;
  acak?: () => number;
  sambung?: (url: string, opsi: IClientOptions) => MqttClient;
  pada: {
    keadaan(k: KeadaanKoneksi): void;
    /** berhenti permanen; tidak akan menyambung lagi */
    selesai(alasan: AlasanSelesai): void;
    pesan(p: PesanMasuk): void;
  };
}

export interface Klien {
  kirimTelemetri(t: Telemetri): void;
  aturKeadaan(k: KeadaanHp): void;
  /** bila sedang menunggu jeda sambung ulang, coba sekarang juga */
  sambungSegera(): void;
  hentikan(): void;
}

export function buatKlien(opsi: OpsiKlien): Klien {
  const jam = opsi.jam ?? Date.now;
  const sambungMqtt = opsi.sambung ?? mqtt.connect;
  const topikStatus = topikPerangkat(opsi.sesiId, opsi.deviceId, "status");
  const topikTelemetri = topikPerangkat(opsi.sesiId, opsi.deviceId, "telemetri");
  const antrean = new Antrean<Telemetri>();

  let klien: MqttClient | null = null;
  let keadaanHp: KeadaanHp = "latar";
  let terhubungSejak: number | null = null;
  let pewaktuKuras: ReturnType<typeof setTimeout> | undefined;
  /** status sudah diakui server dan antrean sudah habis; baru sesudah ini kirim langsung */
  let lancar = false;
  let percobaan = 0;
  /** terisi hanya selagi menunggu jeda sambung ulang */
  let pewaktu: ReturnType<typeof setTimeout> | undefined;
  let berhenti = false;

  const hentikan = () => {
    berhenti = true;
    clearTimeout(pewaktu);
    clearTimeout(pewaktuKuras);
    klien?.end(true);
  };
  const selesai = (alasan: AlasanSelesai) => {
    hentikan();
    opsi.pada.selesai(alasan);
  };

  // Hanya dipanggil saat terhubung, supaya status basi tidak ikut terkirim ulang.
  const kirimStatus = (sesudah?: (galat?: Error) => void) => {
    const status: Status =
      keadaanHp === "online"
        ? { v: VERSI_SKEMA, state: "online", ts: jam(), clock_offset_ms: opsi.selisihJamMs }
        : { v: VERSI_SKEMA, state: "latar", ts: jam() };
    klien?.publish(topikStatus, JSON.stringify(status), { qos: ATURAN_TOPIK.status.qos }, sesudah);
  };
  const terbitkanTelemetri = (t: Telemetri) => {
    klien?.publish(topikTelemetri, JSON.stringify(t), { qos: ATURAN_TOPIK.telemetri.qos });
  };

  // Jendela baru dikeluarkan saat gilirannya, jadi sisanya aman bila koneksi putus lagi.
  const kuras = () => {
    const t = antrean.ambil();
    if (!t) return void (lancar = true);
    terbitkanTelemetri(t);
    pewaktuKuras = setTimeout(kuras, JEDA_KURAS_MS);
  };

  const cobaLagi = () => {
    opsi.pada.keadaan("terputus");
    clearTimeout(pewaktu);
    pewaktu = setTimeout(sambung, jedaSambungUlang(percobaan++, opsi.acak));
  };

  const sambung = () => {
    pewaktu = undefined;
    opsi.pada.keadaan("menyambung");
    const pilihan: IClientOptions = {
      // Mematikan log klien mqtt.js (mencetak paket CONNECT). Belum menutup semuanya: mqtt-packet
      // punya log sendiri yang tetap mencetak token bila localStorage.debug dinyalakan.
      log: () => {},
      protocolVersion: 4,
      clean: true,
      clientId: opsi.deviceId,
      username: opsi.deviceId,
      password: opsi.token,
      keepalive: KEEPALIVE_S,
      connectTimeout: BATAS_SAMBUNG_MS,
      reconnectPeriod: 0,
      queueQoSZero: false,
      resubscribe: false,
      // Bawaan mqtt.js membuat worker blob: yang diblokir CSP.
      timerVariant: "native",
      will: {
        topic: topikStatus,
        payload: JSON.stringify({ v: VERSI_SKEMA, state: "offline" } satisfies Status) as unknown as Buffer,
        qos: ATURAN_TOPIK.status.qos,
        retain: false,
      },
    };
    let c: MqttClient;
    try {
      c = sambungMqtt(opsi.url, pilihan);
    } catch {
      return cobaLagi();
    }
    klien = c;
    const usang = () => berhenti || c !== klien;

    c.on("connect", () => {
      if (usang()) return;
      terhubungSejak = jam();
      c.subscribe(topikPerangkat(opsi.sesiId, opsi.deviceId, "perintah"), { qos: ATURAN_TOPIK.perintah.qos });
      c.subscribe(topikSesi(opsi.sesiId, "siaran"), { qos: ATURAN_TOPIK.siaran.qos });
      c.subscribe(topikSesi(opsi.sesiId, "statistik"), { qos: ATURAN_TOPIK.statistik.qos });
      // Antrean baru dikirim sesudah PUBACK status: mqtt.js bisa menahan pesan QoS 1 sesaat,
      // sehingga telemetri QoS 0 mendahului status.
      kirimStatus((galat) => {
        if (galat || usang() || terhubungSejak === null) return;
        kuras();
      });
      opsi.pada.keadaan("terhubung");
    });
    c.on("message", (topik, isi) => {
      if (usang()) return;
      const p = uraiPesan(topik, isi, opsi);
      if (!p) return;
      if (p.jenis === "perintah" && p.pesan.type === "dikeluarkan") return selesai("dikeluarkan");
      if (p.jenis === "siaran" && p.pesan.type === "sesi_berakhir") return selesai("sesi_berakhir");
      opsi.pada.pesan(p);
    });
    // Pendengar ini wajib ada; galat jaringan diikuti "close", jadi cukup diproses CONNACK-nya.
    c.on("error", (galat) => {
      if (usang()) return;
      const alasan = keputusanConnack((galat as { code?: unknown }).code);
      if (alasan) selesai(alasan);
    });
    c.on("close", () => {
      if (usang()) return;
      if (terhubungSejak !== null && jam() - terhubungSejak >= JEDA_STABIL_MS) percobaan = 0;
      terhubungSejak = null;
      lancar = false;
      klien = null;
      clearTimeout(pewaktuKuras);
      cobaLagi();
    });
  };

  sambung();

  return {
    kirimTelemetri(t) {
      if (berhenti) return;
      if (lancar) terbitkanTelemetri(t);
      else antrean.tambah(t);
    },
    aturKeadaan(k) {
      keadaanHp = k;
      if (!berhenti && terhubungSejak !== null) kirimStatus();
    },
    sambungSegera() {
      if (berhenti || pewaktu === undefined) return;
      clearTimeout(pewaktu);
      sambung();
    },
    hentikan,
  };
}
