/**
 * Mengirim POST /api/join dan memeriksa jawabannya.
 * Berkas ini juga dipakai tes kontrak di apps/server, jadi tidak boleh bergantung pada DOM.
 */
import { skemaInfoJawaban, skemaJoinJawaban, skemaJoinPermintaan, type JoinJawaban } from "@iot/shared";
import { pesanGalat } from "./pesan-galat.js";

/** Batas waktu satu percobaan gabung, termasuk membaca isi jawaban. */
export const BATAS_GABUNG_MS = 10_000;
/** Dipakai bila 429 datang tanpa Retry-After yang bisa dibaca. */
const TUNGGU_BAWAAN_DTK = 10;
const TUNGGU_MAKS_DTK = 3600;
/** Sama dengan batas clock_offset_ms pada skema status. */
const SELISIH_MAKS_MS = 86_400_000;
/** Selisih jam sehari atau lebih (nilai dipotong di batas itu): data sensor ditolak server (B10). */
export const jamMeleset = (selisihMs: number): boolean => Math.abs(selisihMs) >= SELISIH_MAKS_MS;

export type Bidang = "code" | "nickname";

export interface IsianGabung {
  code: string;
  nickname: string;
  platform: string;
}

export type HasilGabung =
  | { ok: true; kode: string; jawaban: JoinJawaban; selisihJamMs: number }
  | { ok: false; galat: string; pesan: string; bidang: Bidang[]; tungguDtk?: number };

export interface AlatGabung {
  ambil?: typeof fetch;
  jam?: () => number;
}

const gagal = (galat: string, bidang: Bidang[] = [], tungguDtk?: number): HasilGabung => ({
  ok: false,
  galat,
  pesan: pesanGalat(galat, tungguDtk),
  bidang,
  ...(tungguDtk === undefined ? {} : { tungguDtk }),
});

const bidangDikenal = (daftar: unknown[]): Bidang[] =>
  (["code", "nickname"] as const).filter((b) => daftar.includes(b));

function lamaTunggu(header: string | null): number {
  const detik = Number(header);
  return Number.isInteger(detik) && detik > 0 ? Math.min(detik, TUNGGU_MAKS_DTK) : TUNGGU_BAWAAN_DTK;
}

/** Menjalankan `kerja` dengan batas waktu; fetch dibatalkan dan janji ditolak bila terlewat. */
async function denganBatas<T>(kerja: (sinyal: AbortSignal) => Promise<T>): Promise<T> {
  const pembatal = new AbortController();
  let pengatur: ReturnType<typeof setTimeout> | undefined;
  const batas = new Promise<never>((_ya, tolak) => {
    pengatur = setTimeout(() => {
      pembatal.abort();
      tolak(new Error("waktu_habis"));
    }, BATAS_GABUNG_MS);
  });
  try {
    return await Promise.race([kerja(pembatal.signal), batas]);
  } finally {
    clearTimeout(pengatur);
  }
}

export async function kirimGabung(isian: IsianGabung, alat: AlatGabung = {}): Promise<HasilGabung> {
  // Keyboard HP sering menambah spasi di akhir nama; skema nama menolak spasi di tepi.
  const periksa = skemaJoinPermintaan.safeParse({ ...isian, nickname: isian.nickname.trim() });
  if (!periksa.success) {
    return gagal("permintaan_tidak_valid", bidangDikenal(periksa.error.issues.map((i) => i.path[0])));
  }

  const ambil = alat.ambil ?? fetch;
  const jam = alat.jam ?? Date.now;
  try {
    return await denganBatas(async (sinyal) => {
      const kirim = jam();
      const balasan = await ambil("/api/join", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(periksa.data),
        signal: sinyal,
      });
      const terima = jam();
      // 429 bisa datang dari proxy tanpa isi JSON, jadi dibaca dari kode statusnya.
      if (balasan.status === 429) {
        return gagal("terlalu_sering", [], lamaTunggu(balasan.headers.get("Retry-After")));
      }
      const isi: unknown = await balasan.json();

      if (balasan.status === 201) {
        const jawaban = skemaJoinJawaban.safeParse(isi);
        if (!jawaban.success) return gagal("jawaban_rusak");
        // Jam server kira-kira dibaca di tengah perjalanan pulang-pergi (skema-pesan.md §6).
        const selisih = Math.round(jawaban.data.server_time - (kirim + terima) / 2);
        return {
          ok: true,
          kode: periksa.data.code,
          jawaban: jawaban.data,
          selisihJamMs: Math.max(-SELISIH_MAKS_MS, Math.min(SELISIH_MAKS_MS, selisih)),
        };
      }

      const { error, fields } = (isi ?? {}) as { error?: unknown; fields?: unknown };
      return gagal(
        typeof error === "string" ? error : "jawaban_rusak",
        Array.isArray(fields) ? bidangDikenal(fields) : [],
      );
    });
  } catch {
    // Jaringan putus, batas waktu, atau isi jawaban bukan JSON.
    return gagal("jaringan");
  }
}

/** Judul sesi untuk layar gabung. Gagal mengambilnya tidak boleh menghalangi formulir. */
export async function ambilJudulSesi(ambil: typeof fetch = fetch): Promise<string | null> {
  try {
    return await denganBatas(async (sinyal) => {
      const balasan = await ambil("/api/info", { signal: sinyal });
      const info = skemaInfoJawaban.safeParse(await balasan.json());
      return info.success ? info.data.session_title : null;
    });
  } catch {
    return null;
  }
}
