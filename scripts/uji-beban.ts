/**
 * Uji beban (tugas 4.4): 500 lalu 1000 perangkat virtual di server SUNGGUHAN, ditambah 10 HP
 * tiruan dan 1 proyektor tiruan. Tidak ikut `npm test` (±3 menit, memakai port dan proses).
 *
 *   npm run uji:beban            (lama tiap tingkat 60 dtk; ubah dengan UJI_DETIK)
 *
 *   [skrip] ──REST──► server (proses anak, DB sementara) ◄──MQTT/WS── 10 HP + 1 proyektor
 *      │                  │
 *      └─ CPU/memori ◄────┘  sesudah selesai: baca tabel peristiwa (tolak_*)
 *
 * Target (docs/rencana-fase4.md) diperiksa pada 500 perangkat; angka 1000 hanya dilaporkan.
 * Skrip penguji berjalan di laptop yang sama dengan server, jadi ikut memakai CPU.
 */
import { execFile } from "node:child_process";
import { cpus, totalmem } from "node:os";
import Database from "better-sqlite3";
import { buatLingkungan, langganan, terbit, tunggu, tungguSampai, type Klien } from "./bantu-uji.js";

const DETIK = Number(process.env.UJI_DETIK ?? 60);
if (!Number.isInteger(DETIK) || DETIK < 10) throw new Error("UJI_DETIK harus bilangan bulat ≥ 10");
const JUMLAH_HP = 10;
const PUTARAN_TANTANGAN = 5;
const TARGET_SIARAN_MS = 1000;
const TARGET_API_P95_MS = 200;

const u = await buatLingkungan("iot-uji-beban-");

let lulus = 0;
let gagal = 0;
function cek(syarat: boolean, pesan: string): void {
  if (syarat) lulus++;
  else gagal++;
  console.log(`  ${syarat ? "✔" : "✘"} ${pesan}`);
}

const persentil = (angka: number[], p: number): number => {
  const urut = [...angka].sort((a, b) => a - b);
  return urut[Math.min(urut.length - 1, Math.ceil((p / 100) * urut.length) - 1)] ?? NaN;
};
const bulat = (n: number) => Math.round(n * 10) / 10;

/** CPU terpakai (ms) dan memori (byte) proses server. null bila tidak bisa dibaca (bukan Windows). */
function sumberDaya(pid: number): Promise<{ cpuMs: number; memori: number } | null> {
  if (process.platform !== "win32") return Promise.resolve(null);
  // Dibulatkan ke bilangan bulat supaya tidak tergantung pemisah desimal Windows.
  const perintah = `$p = Get-Process -Id ${pid}; "$([int64]$p.TotalProcessorTime.TotalMilliseconds) $($p.WorkingSet64)"`;
  return new Promise((selesai) => {
    execFile("powershell", ["-NoProfile", "-Command", perintah], (galat, keluaran) => {
      const [cpuMs, memori] = keluaran.trim().split(" ").map(Number);
      selesai(!galat && Number.isFinite(cpuMs) && Number.isFinite(memori) ? { cpuMs: cpuMs!, memori: memori! } : null);
    });
  });
}

// --- yang dilihat proyektor dan HP ---
const idHp = new Set<string>();
const idVirtualTerlihat = new Set<string>();
let telemetriVirtual = 0;
let telemetriHp = 0;
function padaProyektor(topik: string): void {
  if (!topik.endsWith("/telemetri")) return;
  const id = topik.split("/")[3]!;
  if (idHp.has(id)) telemetriHp++;
  else {
    telemetriVirtual++;
    idVirtualTerlihat.add(id);
  }
}

/** Waktu siaran `tantangan_mulai` tiba di tiap HP pada putaran berjalan. */
let tibaSiaran: number[] = [];
function padaHp(topik: string, b: Buffer): void {
  if (topik.endsWith("/siaran") && b.includes('"tantangan_mulai"')) tibaSiaran.push(performance.now());
}

async function utama(): Promise<void> {
  console.log(`Uji beban: ${cpus()[0]?.model.trim()} (${cpus().length} inti), RAM ${Math.round(totalmem() / 2 ** 30)} GB, Node ${process.version}`);
  let galatServer = 0;
  let dihentikan = 0;
  let logTerbaca = false;
  await u.nyalakan((baris) => {
    if (baris.includes("retensi: sesi lama dibersihkan")) logTerbaca = true;
    if (baris.includes('"level":50')) galatServer++;
    if (baris.includes("perangkat dihentikan")) dihentikan++;
  });

  const wajib = async (method: string, path: string, status: number, body?: unknown): Promise<any> => {
    const r = await u.api(method, path, body);
    if (r.status !== status) throw new Error(`${method} ${path} → ${r.status} ${r.teks.slice(0, 200)}`);
    return r.json;
  };

  await wajib("POST", "/api/dosen/login", 204, { password: u.sandi });
  const sesi = await wajib("POST", "/api/dosen/sesi", 201, { title: "Uji beban" });
  const sesiId: string = sesi.id;

  const mon = await wajib("POST", "/api/dosen/monitor-token", 201);
  const proyektor = await u.sambung(mon.monitor_id, mon.token, padaProyektor);
  if (!proyektor) throw new Error(`proyektor tidak tersambung: ${u.galatMqtt()}`);
  await langganan(proyektor, `kelas/${sesiId}/#`);

  const hp: Array<{ k: Klien; id: string; seq: number }> = [];
  for (let i = 0; i < JUMLAH_HP; i++) {
    const join = await wajib("POST", "/api/join", 201, { code: sesi.code, nickname: `Uji ${i + 1}`, platform: "android" });
    const id: string = join.device_id;
    idHp.add(id);
    const k = await u.sambung(id, join.token, padaHp);
    if (!k) throw new Error(`HP tiruan tidak tersambung: ${u.galatMqtt()}`);
    await langganan(k, `kelas/${sesiId}/siaran`, 1);
    await terbit(k, `kelas/${sesiId}/perangkat/${id}/status`, { v: 1, state: "online", ts: Date.now(), clock_offset_ms: 0 }, 1);
    hp.push({ k, id, seq: 0 });
  }

  // HP tiruan mengirim satu jendela per 2 dtk, disebar merata.
  let terkirimHp = 0;
  let nomor = 0;
  const kirimHp = setInterval(() => {
    const h = hp[nomor++ % JUMLAH_HP]!;
    terkirimHp++;
    void terbit(h.k, `kelas/${sesiId}/perangkat/${h.id}/telemetri`, {
      v: 1, seq: h.seq++, ts: Date.now(), window_ms: 2000, n: 100, activity: "jalan", confidence: 0.9,
      steps: 3, jumps: 0, mag_mean: 10.5, mag_std: 1.8, dom_freq_hz: 1.9, peak_g: 1.6, min_g: 0.5,
      battery: 0.8, bytes_raw: 4800,
    });
  }, 2000 / JUMLAH_HP);

  const hitung = async () => (await wajib("GET", `/api/dosen/sesi/${sesiId}/perangkat`, 200)).counts;

  let jumlah = 0;
  try {
    for (const tingkat of [500, 1000]) {
      const target = tingkat === 500;
      console.log(`\n▶ ${tingkat} perangkat virtual${target ? "" : " (dilaporkan apa adanya)"}`);
      const nilai = (syarat: boolean, pesan: string) => (target ? cek(syarat, pesan) : console.log(`  • ${pesan}${syarat ? "" : "  ← di luar target 500"}`));

      await tunggu(1100); // batas laju buat/hapus: 1 per detik per sesi
      const mulaiBuat = performance.now();
      await wajib("POST", `/api/dosen/sesi/${sesiId}/virtual`, 201, { count: tingkat - jumlah });
      console.log(`  • membuat ${tingkat - jumlah} perangkat: ${Math.round(performance.now() - mulaiBuat)} ms`);
      jumlah = tingkat;
      let online = 0;
      for (const batas = Date.now() + 20_000; Date.now() < batas && online !== tingkat; await tunggu(250)) {
        online = (await hitung()).virtual_online;
      }
      if (online !== tingkat) throw new Error(`hanya ${online}/${tingkat} perangkat online setelah 20 dtk`);
      await tunggu(4000); // pemanasan: tiap perangkat sudah mengirim minimal sekali

      // --- jendela ukur: laju, API, CPU/memori ---
      idVirtualTerlihat.clear();
      const awalDaya = await sumberDaya(u.pid()!);
      const cpuPenguji = process.cpuUsage();
      const awal = { v: telemetriVirtual, h: telemetriHp, kirim: terkirimHp, t: performance.now() };
      const msDaftar: number[] = [];
      const msInfo: number[] = [];
      let onlineMin = tingkat;
      let memoriPuncak = 0;
      const akhirUkur = awal.t + DETIK * 1000;
      let berikutnyaDaya = awal.t + 10_000;
      while (performance.now() < akhirUkur) {
        let t = performance.now();
        const c = await hitung();
        msDaftar.push(performance.now() - t);
        onlineMin = Math.min(onlineMin, c.virtual_online);
        t = performance.now();
        await wajib("GET", "/api/info", 200);
        msInfo.push(performance.now() - t);
        if (performance.now() >= berikutnyaDaya) {
          berikutnyaDaya += 10_000;
          memoriPuncak = Math.max(memoriPuncak, (await sumberDaya(u.pid()!))?.memori ?? 0);
        }
        await tunggu(300);
      }
      const lama = (performance.now() - awal.t) / 1000;
      const lajuVirtual = (telemetriVirtual - awal.v) / lama;
      const terlihat = idVirtualTerlihat.size;
      const akhirDaya = await sumberDaya(u.pid()!);
      const pakaiPenguji = process.cpuUsage(cpuPenguji);
      const lamaNyata = (performance.now() - awal.t) / 1000;

      nilai(onlineMin === tingkat, `perangkat online terendah selama ${DETIK} dtk: ${onlineMin}/${tingkat}`);
      nilai(terlihat === tingkat, `ID virtual yang telemetrinya sampai ke proyektor: ${terlihat}/${tingkat}`);
      nilai(lajuVirtual >= (tingkat / 2) * 0.97, `laju virtual di proyektor: ${bulat(lajuVirtual)} pesan/dtk (harapan ${tingkat / 2})`);
      const hpDikirim = terkirimHp - awal.kirim;
      const hpSampai = telemetriHp - awal.h;
      nilai(hpDikirim - hpSampai <= 2, `telemetri HP tiruan sampai ke proyektor: ${hpSampai}/${hpDikirim}`);
      const p95Daftar = persentil(msDaftar, 95);
      const p95Info = persentil(msInfo, 95);
      nilai(p95Daftar < TARGET_API_P95_MS, `GET …/perangkat: p50 ${bulat(persentil(msDaftar, 50))} ms, p95 ${bulat(p95Daftar)} ms (${msDaftar.length} sampel)`);
      nilai(p95Info < TARGET_API_P95_MS, `GET /api/info: p50 ${bulat(persentil(msInfo, 50))} ms, p95 ${bulat(p95Info)} ms`);

      // --- siaran tantangan ke HP ---
      const siaran: number[] = [];
      let hilang = 0;
      for (let i = 0; i < PUTARAN_TANTANGAN; i++) {
        await tunggu(2100); // mulai/batal berbagi batas 1 per 2 dtk
        tibaSiaran = [];
        const t = performance.now();
        await wajib("POST", `/api/dosen/sesi/${sesiId}/tantangan`, 201, { action: "mulai", kind: "lompat_n", target: 200, duration_s: 60 });
        await tungguSampai(() => tibaSiaran.length >= JUMLAH_HP, 5000);
        hilang += JUMLAH_HP - tibaSiaran.length;
        siaran.push(...tibaSiaran.map((tiba) => tiba - t));
        await tunggu(2100);
        await wajib("POST", `/api/dosen/sesi/${sesiId}/tantangan`, 204, { action: "batal" });
      }
      const terlama = Math.max(...siaran);
      nilai(
        hilang === 0 && terlama < TARGET_SIARAN_MS,
        `siaran tantangan ke ${JUMLAH_HP} HP × ${PUTARAN_TANTANGAN}: p50 ${bulat(persentil(siaran, 50))} ms, terlama ${bulat(terlama)} ms, hilang ${hilang}`,
      );

      if (awalDaya && akhirDaya) {
        memoriPuncak = Math.max(memoriPuncak, akhirDaya.memori);
        console.log(`  • server: CPU ${bulat((akhirDaya.cpuMs - awalDaya.cpuMs) / (lamaNyata * 10))} % satu inti, memori puncak ${Math.round(memoriPuncak / 2 ** 20)} MB`);
      } else console.log("  • CPU/memori server tidak bisa dibaca di sistem ini");
      console.log(`  • skrip penguji: CPU ${bulat((pakaiPenguji.user + pakaiPenguji.system) / (lamaNyata * 10_000))} % satu inti`);
    }
  } finally {
    clearInterval(kirimHp);
  }

  for (const k of [proyektor, ...hp.map((h) => h.k)]) k.c.end(true);
  await u.matikanPaksa();

  console.log("\n▶ Penolakan dan galat (seluruh uji)");
  const db = new Database(u.lokasiDb);
  const tolak = db.prepare("SELECT jenis, COUNT(*) AS n FROM peristiwa WHERE jenis LIKE 'tolak%' GROUP BY jenis").all();
  // Pembanding: tabel harus memuat gabungnya HP tiruan, supaya "tidak ada tolak" bukan lulus kosong.
  const gabung = db.prepare("SELECT COUNT(*) FROM peristiwa WHERE jenis = 'gabung' AND perangkat_id IS NOT NULL").pluck().get();
  db.close();
  cek(gabung === JUMLAH_HP, `peristiwa gabung terbaca: ${gabung}/${JUMLAH_HP}`);
  cek(tolak.length === 0, `peristiwa tolak_*: ${tolak.length === 0 ? "tidak ada" : JSON.stringify(tolak)}`);
  cek(logTerbaca, `log server terbaca (baris awal "retensi"): ${logTerbaca ? "ya" : "tidak"}`);
  cek(dihentikan === 0, `peringatan "perangkat dihentikan": ${dihentikan}`);
  cek(galatServer === 0, `baris galat di log server: ${galatServer}`);
}

try {
  await utama();
} catch (galat) {
  gagal++;
  console.log(`\n✘ uji berhenti: ${galat instanceof Error ? galat.message : String(galat)}`);
} finally {
  await u.bersihkan();
}
console.log(`\nHasil uji beban: ${lulus} lulus, ${gagal} gagal`);
process.exit(gagal === 0 ? 0 : 1);
