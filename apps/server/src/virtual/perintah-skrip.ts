/**
 * Isi perintah `npm run virtual` (tugas 4.3): kendali perangkat virtual sebelum ada panel dosen.
 * Dipakai scripts/virtual.ts.
 *
 *   pastikan server kelas ──► login ─┬─► sesi: buat sesi baru ──────────────────┬─► logout
 *                                    └─► cari sesi aktif ─► tambah/hapus/status ┘
 *
 * Alamatnya selalu 127.0.0.1 (tidak bisa diatur), pengalihan ditolak, dan scripts/virtual.ts
 * menolak berjalan bila Node memakai proxy, supaya kata sandi dosen tidak terkirim ke luar laptop.
 * Kata sandi baru dikirim setelah /api/info dijawab seperti server kelas; ini mencegah salah kirim
 * ke aplikasi lain di port yang sama, bukan program yang sengaja meniru. Kata sandi dan cookie
 * tidak pernah dicetak.
 */
import { skemaBuatSesi, skemaInfoJawaban } from "@iot/shared";

export const CARA_PAKAI = `Cara pakai:
  npm run virtual -- sesi "<judul>"           buat sesi kelas baru (cetak kode gabung)
  npm run virtual -- tambah <jumlah 1–1000>   buat perangkat virtual di sesi aktif
  npm run virtual -- hapus                    hapus semua perangkat virtual
  npm run virtual -- status                   tampilkan jumlah perangkat`;

const BATAS_WAKTU_MS = 10_000;

export interface OpsiPerintahVirtual {
  port: number;
  kataSandi: string;
  ambil: typeof fetch;
  tulis: (baris: string) => void;
}

type Perintah =
  | { jenis: "sesi"; judul: string }
  | { jenis: "tambah"; jumlah: number }
  | { jenis: "hapus" }
  | { jenis: "status" };

function uraiArgumen(argumen: readonly string[]): Perintah | null {
  const [nama, nilai, ...lebih] = argumen;
  if (lebih.length > 0) return null;
  if (nama === "sesi") return nilai === undefined ? null : { jenis: nama, judul: nilai };
  if (nama === "tambah") {
    const jumlah = /^\d{1,4}$/.test(nilai ?? "") ? Number(nilai) : 0;
    return jumlah >= 1 && jumlah <= 1000 ? { jenis: "tambah", jumlah } : null;
  }
  if ((nama === "hapus" || nama === "status") && nilai === undefined) return { jenis: nama };
  return null;
}

/**
 * Apakah fetch Node akan memakai proxy dari lingkungan? Dengan proxy, permintaan ke 127.0.0.1
 * (termasuk kata sandi) bisa melewati mesin lain (review keamanan 4.3, temuan 1).
 */
export function memakaiProxy(env: Record<string, string | undefined>, argumenNode: readonly string[]): boolean {
  return (
    // Hanya "0" atau kosong yang berarti mati; nilai lain dianggap menyala (gagal ke sisi aman).
    !["", "0", undefined].includes(env["NODE_USE_ENV_PROXY"]) ||
    argumenNode.includes("--use-env-proxy") ||
    (env["NODE_OPTIONS"] ?? "").includes("--use-env-proxy")
  );
}

/** Buang karakter kendali dan pembalik arah, supaya teks dari server tidak mengacaukan terminal. */
const bersih = (teks: unknown): string => String(teks).replace(/[\p{Cc}\p{Cf}]/gu, "");

/** Galat yang pesannya aman dan cukup ditampilkan apa adanya. */
class GalatPakai extends Error {}

/** Hasil: kode keluar (0 berhasil, 1 gagal, 2 argumen salah). */
export async function jalankanPerintahVirtual(
  argumen: readonly string[],
  opsi: OpsiPerintahVirtual,
): Promise<number> {
  const perintah = uraiArgumen(argumen);
  if (!perintah) {
    opsi.tulis(CARA_PAKAI);
    return 2;
  }
  // Aturan judul sama dengan server; diperiksa di sini supaya salah ketik tidak perlu login dulu.
  if (perintah.jenis === "sesi" && !skemaBuatSesi.safeParse({ title: perintah.judul }).success) {
    opsi.tulis("Judul sesi harus 1–80 karakter teks biasa, satu baris.");
    return 2;
  }

  const asal = `http://127.0.0.1:${opsi.port}`;
  const takTerhubung = `Server tidak bisa dihubungi di ${asal}. Sudah dinyalakan, dan PORT di .env sama?`;
  let cookie = "";
  const minta = async (method: string, path: string, body?: unknown) => {
    const headers: Record<string, string> = { origin: asal };
    if (cookie) headers["cookie"] = cookie;
    if (body !== undefined) headers["content-type"] = "application/json";
    let r: Response;
    let teks: string;
    try {
      r = await opsi.ambil(`${asal}/api${path}`, {
        method,
        headers,
        redirect: "error",
        signal: AbortSignal.timeout(BATAS_WAKTU_MS),
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      teks = await r.text();
    } catch {
      throw new GalatPakai(takTerhubung);
    }
    let json: unknown = null;
    try {
      json = teks ? JSON.parse(teks) : null;
    } catch {
      // bukan JSON; ditangani lewat status di bawah
    }
    return { status: r.status, json, headers: r.headers };
  };

  /** Pastikan status sesuai harapan; selain itu hentikan dengan pesan yang jelas. */
  const wajib = (j: Awaited<ReturnType<typeof minta>>, status: number): any => {
    if (j.status === status) return j.json;
    const kode = (j.json as { error?: unknown } | null)?.error;
    if (kode === "sesi_aktif_masih_ada") {
      throw new GalatPakai("Masih ada sesi aktif, jadi sesi baru tidak dibuat. Lihat dengan: npm run virtual -- status");
    }
    if (kode === "batas_virtual") {
      throw new GalatPakai("Batas perangkat virtual tercapai (1000 aktif atau 3000 per sesi).");
    }
    if (j.status === 429) {
      throw new GalatPakai(`Terlalu sering. Coba lagi dalam ${bersih(j.headers.get("retry-after") ?? "beberapa")} detik.`);
    }
    throw new GalatPakai(`Server menjawab ${j.status}${typeof kode === "string" ? ` (${bersih(kode)})` : ""}.`);
  };

  try {
    const info = await minta("GET", "/info");
    if (info.status !== 200 || !skemaInfoJawaban.safeParse(info.json).success) {
      throw new GalatPakai(`Yang menjawab di ${asal} bukan server kelas. Kata sandi tidak dikirim; periksa PORT.`);
    }

    const masuk = await minta("POST", "/dosen/login", { password: opsi.kataSandi });
    if (masuk.status === 401) {
      throw new GalatPakai("Login ditolak: TEACHER_PASSWORD di .env tidak sama dengan yang dipakai server.");
    }
    wajib(masuk, 204);
    // Ambil cookie dosen menurut namanya, bukan sekadar yang pertama (review 4.5, K1).
    cookie = masuk.headers.getSetCookie().find((c) => c.startsWith("dosen="))?.split(";")[0] ?? "";
    if (cookie === "") throw new GalatPakai("Login berhasil tetapi cookie dosen tidak diterima dari server.");

    /** Perintah selain `sesi` bekerja pada sesi yang sedang aktif. */
    const pakaiSesiAktif = async (p: Exclude<Perintah, { jenis: "sesi" }>) => {
      const daftar = wajib(await minta("GET", "/dosen/sesi"), 200) as { id: string; title: string; code: string; status: string }[];
      const sesi = daftar.find((s) => s.status === "aktif");
      if (!sesi) throw new GalatPakai('Belum ada sesi aktif. Buat dulu: npm run virtual -- sesi "Judul"');
      const dasar = `/dosen/sesi/${encodeURIComponent(sesi.id)}`;
      opsi.tulis(`Sesi "${bersih(sesi.title)}" (kode ${bersih(sesi.code)})`);

      if (p.jenis === "tambah") {
        const j = wajib(await minta("POST", `${dasar}/virtual`, { count: p.jumlah }), 201);
        opsi.tulis(`${bersih(j.created)} perangkat virtual dibuat (total ${bersih(j.total)}).`);
      } else if (p.jenis === "hapus") {
        const j = wajib(await minta("DELETE", `${dasar}/virtual`), 200);
        opsi.tulis(`${bersih(j.removed)} perangkat virtual dihapus.`);
      } else {
        const { counts: c } = wajib(await minta("GET", `${dasar}/perangkat`), 200);
        opsi.tulis(`Perangkat virtual: ${bersih(c.virtual)} (online ${bersih(c.virtual_online)})`);
        opsi.tulis(`HP: ${bersih(c.hp)} (online ${bersih(c.hp_online)})`);
      }
    };

    try {
      if (perintah.jenis === "sesi") {
        const j = wajib(await minta("POST", "/dosen/sesi", { title: perintah.judul }), 201);
        opsi.tulis(`Sesi "${bersih(j.title)}" dibuat. Kode gabung: ${bersih(j.code)}`);
      } else {
        await pakaiSesiAktif(perintah);
      }
    } finally {
      // Login di server dibatalkan; gagal logout tidak mengubah hasil perintah.
      await minta("POST", "/dosen/logout").catch(() => {});
    }
    return 0;
  } catch (galat) {
    // Selain GalatPakai berarti bentuk jawaban tidak sesuai harapan; jejak galat tidak ditampilkan.
    opsi.tulis(galat instanceof GalatPakai ? galat.message : "Jawaban server tidak dikenali.");
    return 1;
  }
}
