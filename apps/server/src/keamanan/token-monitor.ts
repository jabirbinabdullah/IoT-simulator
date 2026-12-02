/**
 * Token MQTT hanya-baca untuk proyektor (peran `monitor`, tugas 3.5).
 *
 * Disimpan di MEMORI (keputusan lead rencana Fase 3): server di-restart = semua token monitor
 * hangus, dan dosen cukup membuat token baru dari panel. Seperti token perangkat, yang
 * disimpan hanya hash SHA-256-nya (B2).
 *
 *   dosen ──POST /api/dosen/monitor-token──► { monitor_id, token }
 *   proyektor ──CONNECT user=monitor_id pass=token──► broker ──periksa()──► sesi
 */
import { buatId } from "./acak.js";
import { buatToken, cocokToken, hashToken } from "./token.js";

/** Lama berlaku token monitor: 8 jam (sama dengan login dosen). */
export const LAMA_TOKEN_MONITOR_MS = 8 * 60 * 60 * 1000;
/** Paling banyak 5 token monitor aktif per sesi (keputusan lead 3.5). */
export const BATAS_TOKEN_MONITOR_PER_SESI = 5;

interface Entri {
  hash: string;
  sesiId: string;
  kedaluwarsa: number;
}

export type HasilBuatMonitor =
  | { ok: true; monitorId: string; token: string; kedaluwarsa: number }
  | { ok: false; alasan: "batas_token_monitor" };

export class DaftarTokenMonitor {
  private readonly entri = new Map<string, Entri>();

  constructor(private readonly jam: () => number = Date.now) {}

  /** Membuat token monitor baru untuk satu sesi. Token asli hanya dikembalikan sekali ini. */
  buat(sesiId: string): HasilBuatMonitor {
    this.bersihkan();
    let aktif = 0;
    for (const e of this.entri.values()) if (e.sesiId === sesiId) aktif++;
    if (aktif >= BATAS_TOKEN_MONITOR_PER_SESI) return { ok: false, alasan: "batas_token_monitor" };

    let monitorId = buatId();
    while (this.entri.has(monitorId)) monitorId = buatId();
    const token = buatToken();
    const kedaluwarsa = this.jam() + LAMA_TOKEN_MONITOR_MS;
    this.entri.set(monitorId, { hash: hashToken(token), sesiId, kedaluwarsa });
    return { ok: true, monitorId, token, kedaluwarsa };
  }

  /** Apakah monitor_id ini dikenal (tanpa memeriksa token)? */
  dikenal(monitorId: string): boolean {
    return this.entri.has(monitorId);
  }

  /** ID sesi bila monitor_id + token sah dan belum kedaluwarsa; selain itu null. */
  periksa(monitorId: string, token: unknown): string | null {
    const e = this.entri.get(monitorId);
    if (!e) return null;
    if (this.jam() >= e.kedaluwarsa) {
      this.entri.delete(monitorId);
      return null;
    }
    return cocokToken(token, e.hash) ? e.sesiId : null;
  }

  /** Hapus semua token milik sesi (sesi berakhir/dihapus). */
  hapusSesi(sesiId: string): void {
    for (const [id, e] of this.entri) if (e.sesiId === sesiId) this.entri.delete(id);
  }

  /** Buang token yang sudah kedaluwarsa. */
  bersihkan(): void {
    const kini = this.jam();
    for (const [id, e] of this.entri) if (kini >= e.kedaluwarsa) this.entri.delete(id);
  }

  get ukuran(): number {
    return this.entri.size;
  }
}
