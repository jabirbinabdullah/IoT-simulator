/**
 * Penggerak perangkat virtual (tugas 4.2). Berjalan di dalam proses server.
 *
 *   timer 100 ms ──► tiap 1 dtk: cocokkan dengan DB (virtual aktif di sesi aktif)
 *               │        baru → virtualOnline (satu transaksi per sesi) · hilang → dilupakan
 *               └──► perangkat yang gilirannya tiba:
 *                      PerangkatSintetis.jendela(giliran) → terbitkanVirtual
 *
 * Tiap perangkat punya giliran sendiri (kelipatan 100 ms di dalam jendela 2 dtk), jadi kiriman
 * tersebar dan siaran dosen tidak antre di belakang 1000 telemetri. Bila server tersendat atau jam
 * diubah, giliran dipindah ke giliran berikutnya tanpa mengejar yang terlewat.
 *
 * Syarat dari review 3.9b: virtualOnline dulu; 0,5 pesan/dtk (jauh di bawah ember 2/dtk);
 * perangkat yang pesannya ditolak ingest dihentikan sampai server dinyalakan ulang atau perangkat
 * dibuat ulang, supaya tabel peristiwa tidak dibanjiri.
 */
import { JENDELA_MS } from "@iot/shared";
import type { Repositori } from "../db/repositori.js";
import { PeredamPeristiwa } from "../keamanan/peredam-peristiwa.js";
import type { LayananMqtt } from "../mqtt/broker.js";
import { PerangkatSintetis } from "./perilaku.js";

export const SELANG_TICK_MS = 100;
/** Selang pencocokan daftar perangkat dengan database. */
export const SELANG_COCOKKAN_MS = 1000;
const JUMLAH_GILIRAN = JENDELA_MS / SELANG_TICK_MS;

export interface OpsiPenggerak {
  jam: () => number;
  repo: Pick<Repositori, "daftarSesiAktif" | "idVirtualAktif" | "dalamTransaksi">;
  mqtt: Pick<LayananMqtt, "virtualOnline" | "virtualOffline" | "terbitkanVirtual">;
  /** dipanggil paling banyak 1× per menit per jenis galat */
  padaGalat?: (galat: unknown, pesan: string) => void;
}

interface Anggota {
  sesiId: string;
  perangkat: PerangkatSintetis;
  /** awal jendela berikutnya (ms epoch) */
  giliran: number;
}

/** Benih dari ID perangkat (FNV-1a), supaya tiap perangkat punya ciri sendiri yang tetap. */
function benihDari(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

export class PenggerakVirtual {
  private readonly anggota = new Map<string, Anggota>();
  /** perangkat yang dihentikan karena pesannya ditolak */
  private readonly dihentikan = new Set<string>();
  private readonly peredam: PeredamPeristiwa<{ galat: unknown; pesan: string }>;
  private cocokTerakhir: number | null = null;
  private nomorGiliran = 0;
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly opsi: OpsiPenggerak) {
    this.peredam = new PeredamPeristiwa({
      jam: opsi.jam,
      catat: ({ galat, pesan }) => opsi.padaGalat?.(galat, pesan),
    });
  }

  mulai(): void {
    if (this.timer) return;
    const t = setInterval(() => this.tick(), SELANG_TICK_MS);
    t.unref();
    this.timer = t;
  }

  berhenti(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Satu putaran (dipanggil timer; tes memanggilnya langsung). Tidak pernah melempar. */
  tick(): void {
    const kini = this.opsi.jam();
    const sejak = this.cocokTerakhir === null ? null : kini - this.cocokTerakhir;
    if (sejak === null || sejak >= SELANG_COCOKKAN_MS || sejak < 0) {
      this.cocokTerakhir = kini;
      try {
        this.cocokkan(kini);
      } catch (galat) {
        this.lapor("cocokkan", galat, "penggerak virtual: baca daftar perangkat gagal");
      }
    }
    for (const [id, a] of this.anggota) {
      // Tertinggal ≥ 1 jendela (tersendat) atau terlalu jauh di depan (jam mundur): pindah ke
      // giliran berikutnya dengan sisa bagi yang sama, supaya sebarannya tidak rusak.
      const selisih = kini - a.giliran;
      if (selisih >= JENDELA_MS || selisih < -JENDELA_MS) a.giliran += Math.ceil(selisih / JENDELA_MS) * JENDELA_MS;
      if (a.giliran > kini) continue;
      const mulai = a.giliran;
      a.giliran += JENDELA_MS;
      try {
        this.kirim(id, a, mulai);
      } catch (galat) {
        this.lapor("kirim", galat, "penggerak virtual: kirim telemetri gagal");
      }
    }
  }

  private kirim(id: string, a: Anggota, mulai: number): void {
    const hasil = a.perangkat.jendela(mulai);
    if (!hasil) return;
    const h = this.opsi.mqtt.terbitkanVirtual(a.sesiId, id, hasil.telemetri);
    if (h.ok || h.alasan === "galat") return; // galat database bersifat sementara dan sudah dicatat broker
    this.anggota.delete(id);
    if (h.alasan === "bukan_virtual") return; // baru dihapus atau sesinya berakhir
    this.dihentikan.add(id);
    // Status di database ikut diturunkan, supaya angka "online" tidak menyesatkan (review 4.5, P1).
    try {
      this.opsi.mqtt.virtualOffline(a.sesiId, [id]);
    } catch (galat) {
      this.lapor("offline", galat, "penggerak virtual: menurunkan status perangkat yang dihentikan gagal");
    }
    // Satu baris per menit, memuat jumlah perangkat yang sedang dihentikan (review 4.5, P3).
    this.lapor(
      "ditolak",
      new Error(`alasan: ${h.alasan}`),
      `penggerak virtual: perangkat dihentikan, pesannya ditolak (${this.dihentikan.size} perangkat dihentikan)`,
    );
  }

  private cocokkan(kini: number): void {
    const ada = new Set<string>();
    let gagal: unknown = null;
    let adaGagal = false;
    for (const sesi of this.opsi.repo.daftarSesiAktif()) {
      // Galat di satu sesi tidak boleh menghentikan sesi lain (review 4.5, P2).
      try {
        const baru: string[] = [];
        for (const id of this.opsi.repo.idVirtualAktif(sesi.id)) {
          ada.add(id);
          if (!this.anggota.has(id) && !this.dihentikan.has(id)) baru.push(id);
        }
        if (baru.length > 0) this.tambah(sesi.id, baru, kini);
      } catch (galat) {
        if (!adaGagal) gagal = galat;
        adaGagal = true;
      }
    }
    // Bila ada sesi yang gagal dibaca, daftar `ada` belum lengkap: jangan melupakan siapa pun
    // pada putaran ini, supaya perangkat sesi itu tidak hilang karena galat sementara.
    if (!adaGagal) {
      for (const id of this.anggota.keys()) if (!ada.has(id)) this.anggota.delete(id);
      for (const id of this.dihentikan) if (!ada.has(id)) this.dihentikan.delete(id);
    } else {
      this.lapor("cocokkan", gagal, "penggerak virtual: baca daftar perangkat gagal");
    }
  }

  /** Online-kan dalam satu transaksi; yang gagal dicoba lagi pada pencocokan berikutnya. */
  private tambah(sesiId: string, ids: readonly string[], kini: number): void {
    const online: string[] = [];
    try {
      this.opsi.repo.dalamTransaksi(() => {
        for (const id of ids) if (this.opsi.mqtt.virtualOnline(sesiId, [id]) === 1) online.push(id);
      });
    } catch (galat) {
      // Database dibatalkan, tetapi ingest sudah mengira mereka online: kembalikan, supaya
      // percobaan berikutnya menulis status lagi.
      this.opsi.mqtt.virtualOffline(sesiId, online);
      throw galat;
    }
    for (const id of online) {
      const geser = (this.nomorGiliran++ % JUMLAH_GILIRAN) * SELANG_TICK_MS;
      this.anggota.set(id, { sesiId, perangkat: new PerangkatSintetis(benihDari(id)), giliran: kini + geser });
    }
  }

  private lapor(kunci: string, galat: unknown, pesan: string): void {
    this.peredam.lapor(kunci, { galat, pesan });
  }
}
