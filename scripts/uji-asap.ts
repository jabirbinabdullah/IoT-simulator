/**
 * Uji asap (tugas 3.10, Q3): server SUNGGUHAN dinyalakan sebagai proses terpisah, lalu seluruh
 * alur kelas dijalankan lewat HTTP dan MQTT-over-WebSocket, termasuk server mati mendadak dan
 * menyala lagi. Tidak ikut `npm test` (memakai port dan proses sungguhan).
 *
 *   npm run uji:asap
 *
 *   [skrip] ──HTTP──► server (proses anak) ◄──MQTT/WS── [HP tiruan] + [proyektor tiruan]
 *             │                  │
 *             │                  └─ SQLite di folder sementara (dihapus di akhir)
 *             └─ matikan paksa → nyalakan lagi → periksa data dan status pulih
 *
 * Kata sandi dosen dibuat acak setiap kali dan tidak pernah dicetak. .env tidak dibaca karena
 * semua variabel yang dipakai server diisi di sini (main.ts tidak menimpa variabel yang sudah ada).
 */
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import mqtt, { type MqttClient } from "mqtt";

const AKAR = fileURLToPath(new URL("../", import.meta.url));
const MAIN = resolve(AKAR, "apps/server/src/main.ts");
const folder = mkdtempSync(join(tmpdir(), "iot-uji-asap-"));
const SANDI = randomBytes(24).toString("hex");

let lulus = 0;
let gagal = 0;
function cek(syarat: boolean, pesan: string, detail?: unknown): void {
  if (syarat) {
    lulus++;
    console.log(`  ✔ ${pesan}`);
  } else {
    gagal++;
    console.log(`  ✘ ${pesan}${detail === undefined ? "" : ` → ${JSON.stringify(detail)}`}`);
  }
}
const langkah = (judul: string) => console.log(`\n▶ ${judul}`);
const tunggu = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function portBebas(): Promise<number> {
  return new Promise((selesai, gagalkan) => {
    const s = createServer();
    s.once("error", gagalkan);
    s.listen(0, "127.0.0.1", () => {
      const a = s.address();
      const port = typeof a === "object" && a ? a.port : 0;
      s.close(() => selesai(port));
    });
  });
}

// ---------------------------------------------------------------------------
// Proses server
// ---------------------------------------------------------------------------

let server: ChildProcess | null = null;
let PORT = 0;
let ASAL = "";

async function nyalakan(): Promise<void> {
  const anak = spawn(process.execPath, ["--import", "tsx", MAIN], {
    cwd: AKAR,
    env: {
      ...process.env,
      TEACHER_PASSWORD: SANDI,
      PORT: String(PORT),
      HOST: "127.0.0.1",
      DB_PATH: join(folder, "kelas.sqlite"),
      PUBLIC_URL: "",
      SIMPAN_VIRTUAL: "0",
      RETENTION_DAYS: "7",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  server = anak;
  let log = "";
  anak.stdout?.on("data", (b: Buffer) => (log += b.toString()));
  anak.stderr?.on("data", (b: Buffer) => (log += b.toString()));
  const batas = Date.now() + 30_000;
  while (Date.now() < batas) {
    if (anak.exitCode !== null) throw new Error(`server berhenti saat menyala:\n${log.slice(-2000)}`);
    try {
      const r = await fetch(`${ASAL}/api/info`);
      if (r.ok) return;
    } catch {
      // belum siap
    }
    await tunggu(200);
  }
  throw new Error(`server tidak siap dalam 30 dtk:\n${log.slice(-2000)}`);
}

/** Matikan paksa (seperti laptop mati/aplikasi ditutup paksa), tanpa sempat membereskan apa pun. */
async function matikanPaksa(): Promise<void> {
  const anak = server;
  if (!anak || anak.exitCode !== null) return;
  await new Promise<void>((selesai) => {
    anak.once("exit", () => selesai());
    anak.kill("SIGKILL");
  });
  server = null;
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

let cookie = "";
async function api(method: string, path: string, body?: unknown): Promise<{ status: number; json: any; teks: string }> {
  const headers: Record<string, string> = { origin: ASAL };
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers["content-type"] = "application/json";
  const r = await fetch(`${ASAL}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const teks = await r.text();
  let json: any = null;
  try {
    json = teks ? JSON.parse(teks) : null;
  } catch {
    // bukan JSON (mis. CSV)
  }
  const set = r.headers.getSetCookie().find((c) => c.startsWith("dosen="));
  if (set) cookie = set.split(";")[0]!;
  return { status: r.status, json, teks };
}

// ---------------------------------------------------------------------------
// MQTT
// ---------------------------------------------------------------------------

let galatTerakhir = "";

interface Klien {
  c: MqttClient;
  pesan: Array<{ topic: string; isi: any }>;
  putus: () => boolean;
}

function sambung(username: string, password: string): Promise<Klien | null> {
  return new Promise((selesai) => {
    const c = mqtt.connect(`ws://127.0.0.1:${PORT}/mqtt`, {
      clientId: username,
      username,
      password,
      clean: true,
      keepalive: 30,
      reconnectPeriod: 0,
      connectTimeout: 5000,
    });
    let tutup = false;
    const k: Klien = { c, pesan: [], putus: () => tutup };
    c.on("message", (topic, b) => {
      let isi: unknown = b.toString();
      try {
        isi = JSON.parse(b.toString());
      } catch {
        // biarkan teks
      }
      k.pesan.push({ topic, isi });
    });
    c.on("close", () => (tutup = true));
    c.on("error", (e) => (galatTerakhir = e.message));
    c.once("connect", () => selesai(k));
    c.once("close", () => selesai(null));
  });
}

const terbit = (k: Klien, topik: string, isi: unknown, qos: 0 | 1 = 0) =>
  new Promise<void>((selesai) => k.c.publish(topik, JSON.stringify(isi), { qos }, () => selesai()));

const langganan = (k: Klien, topik: string, qos: 0 | 1 = 0) =>
  new Promise<number>((selesai) =>
    k.c.subscribe(topik, { qos }, (_e, _s, paket) => selesai((paket as { granted?: number[] })?.granted?.[0] ?? -1)),
  );

async function tungguSampai(cek: () => boolean, ms = 5000): Promise<boolean> {
  const batas = Date.now() + ms;
  while (Date.now() < batas) {
    if (cek()) return true;
    await tunggu(100);
  }
  return cek();
}

let seq = 0;
const telemetri = (o: Record<string, unknown> = {}) => ({
  v: 1,
  seq: seq++,
  ts: Date.now(),
  window_ms: 5000,
  n: 250,
  activity: "jalan",
  confidence: 0.9,
  steps: 4,
  jumps: 0,
  mag_mean: 10.5,
  mag_std: 1.8,
  dom_freq_hz: 1.9,
  peak_g: 1.6,
  min_g: 0.5,
  battery: 0.8,
  bytes_raw: 12000,
  ...o,
});

// ---------------------------------------------------------------------------
// Alur
// ---------------------------------------------------------------------------

async function utama(): Promise<void> {
  PORT = await portBebas();
  ASAL = `http://localhost:${PORT}`;
  console.log(`Uji asap: server di ${ASAL}, DB sementara di ${folder}`);

  langkah("1. Server menyala");
  await nyalakan();
  const info = await api("GET", "/api/info");
  cek(info.status === 200 && info.json.session_title === null, "GET /api/info 200, belum ada sesi", info.json);

  langkah("2. Dosen login dan membuat sesi");
  cek((await api("POST", "/api/dosen/login", { password: "salah-" + SANDI })).status === 401, "sandi salah → 401");
  cek((await api("POST", "/api/dosen/login", { password: SANDI })).status === 204 && cookie !== "", "sandi benar → 204 + cookie");
  const sesi = await api("POST", "/api/dosen/sesi", { title: "Uji asap" });
  cek(sesi.status === 201, "sesi dibuat", sesi.json);
  const sesiId: string = sesi.json.id;
  const kode: string = sesi.json.code;

  langkah("3. HP bergabung dan tersambung ke MQTT");
  const join = await api("POST", "/api/join", { code: kode, nickname: "Rina", platform: "android" });
  cek(join.status === 201 && /^[0-9a-f]{64}$/.test(join.json?.token ?? ""), "join → 201 + token", join.status);
  const hpId: string = join.json.device_id;
  const token: string = join.json.token;
  const salahToken = await sambung(hpId, "0".repeat(64));
  cek(salahToken === null, "token salah ditolak broker");
  const hp = await sambung(hpId, token);
  cek(hp !== null, "token benar → tersambung");
  if (!hp) throw new Error("HP tidak tersambung; alur berhenti");
  cek((await langganan(hp, `kelas/${sesiId}/perangkat/${hpId}/perintah`, 1)) === 1, "HP berlangganan perintah (QoS 1)");
  cek((await langganan(hp, `kelas/${sesiId}/perangkat/lainlain01/perintah`)) === 128, "HP tidak boleh berlangganan perintah HP lain");

  langkah("4. Proyektor (token monitor) menerima statistik");
  const mon = await api("POST", "/api/dosen/monitor-token");
  cek(mon.status === 201, "token monitor dibuat");
  const proyektor = await sambung(mon.json.monitor_id, mon.json.token);
  cek(proyektor !== null, "proyektor tersambung", { galat: galatTerakhir, kunci: Object.keys(mon.json ?? {}) });
  if (!proyektor) throw new Error("proyektor tidak tersambung");
  await langganan(proyektor, `kelas/${sesiId}/#`);

  langkah("5. HP mengirim status dan telemetri");
  await terbit(hp, `kelas/${sesiId}/perangkat/${hpId}/status`, { v: 1, state: "online", ts: Date.now(), clock_offset_ms: 0 }, 1);
  for (let i = 0; i < 3; i++) {
    await terbit(hp, `kelas/${sesiId}/perangkat/${hpId}/telemetri`, telemetri());
    await tunggu(1100);
  }
  const adaTelemetri = await tungguSampai(() => proyektor.pesan.some((p) => p.topic.endsWith("/telemetri")));
  cek(adaTelemetri, "telemetri HP diteruskan ke proyektor");
  const adaStat = await tungguSampai(() =>
    proyektor.pesan.some((p) => p.topic.endsWith("/statistik") && p.isi?.online?.hp === 1 && p.isi?.total_steps > 0),
  );
  cek(adaStat, "statistik: 1 HP online, total langkah > 0");
  const bocor = proyektor.pesan.some((p) => JSON.stringify(p.isi).includes('"battery"') && !p.topic.endsWith("/telemetri"));
  cek(!bocor, "statistik/metrik tidak memuat baterai");
  const telProyektor = proyektor.pesan.filter((p) => p.topic.endsWith("/telemetri"));
  cek(telProyektor.length > 0 && telProyektor.every((p) => p.isi?.battery === null), "telemetri di proyektor tanpa level baterai (battery: null)");

  const daftar1 = await api("GET", `/api/dosen/sesi/${sesiId}/perangkat`);
  const rina1 = daftar1.json?.devices?.[0];
  cek(daftar1.status === 200 && rina1?.status === "online" && rina1?.steps > 0, "daftar perangkat: Rina online dengan langkah", rina1);
  cek(!daftar1.teks.includes("token"), "daftar perangkat tanpa token");
  const langkahSebelum: number = rina1?.steps ?? -1;

  const buatVirtual = await api("POST", `/api/dosen/sesi/${sesiId}/virtual`, { count: 20 });
  cek(buatVirtual.status === 201, "20 perangkat virtual dibuat", buatVirtual.json);
  const idVirtual = () =>
    new Set(
      proyektor.pesan
        .filter((p) => p.topic.endsWith("/telemetri") && !p.topic.includes(hpId))
        .map((p) => p.topic.split("/")[3]),
    );
  cek(await tungguSampai(() => idVirtual().size === 20, 15_000), "telemetri 20 perangkat virtual sampai ke proyektor", idVirtual().size);
  const statVirtual = () => proyektor.pesan.filter((p) => p.topic.endsWith("/statistik")).at(-1)?.isi?.online?.virtual;
  cek(await tungguSampai(() => statVirtual() === 20), "statistik: 20 perangkat virtual online", statVirtual());
  const virtualOnline = async (): Promise<number> =>
    (await api("GET", `/api/dosen/sesi/${sesiId}/perangkat`)).json?.counts?.virtual_online ?? -1;

  langkah("6. Server mati mendadak lalu menyala lagi");
  await tunggu(1500); // beri waktu antrean jendela ditulis ke DB (flush berkala)
  await matikanPaksa();
  const mulaiPutus = Date.now();
  const sadar = await tungguSampai(() => hp.putus(), 60_000);
  cek(sadar, "HP melihat koneksi putus", { detik: (Date.now() - mulaiPutus) / 1000 });
  console.log(`    (HP sadar server mati setelah ${((Date.now() - mulaiPutus) / 1000).toFixed(1)} dtk)`);
  await nyalakan();
  cookie = "";
  const lama = await api("GET", "/api/dosen/sesi");
  cek(lama.status === 401, "login dosen hilang setelah restart (di memori) → 401");
  cek((await api("POST", "/api/dosen/login", { password: SANDI })).status === 204, "login ulang berhasil");
  const sesi2 = await api("GET", "/api/dosen/sesi");
  cek(sesi2.json?.some((s: any) => s.id === sesiId && s.status === "aktif"), "sesi masih aktif");
  const daftar2 = await api("GET", `/api/dosen/sesi/${sesiId}/perangkat`);
  const rina2 = daftar2.json?.devices?.[0];
  cek(rina2?.status === "offline", "HP tampil offline setelah restart", rina2?.status);
  cek(rina2?.steps === langkahSebelum, "total langkah dipulihkan dari DB", { sebelum: langkahSebelum, sesudah: rina2?.steps });

  let bergerak = await virtualOnline();
  for (let i = 0; i < 50 && bergerak !== 20; i++) {
    await tunggu(100);
    bergerak = await virtualOnline();
  }
  cek(bergerak === 20, "perangkat virtual online lagi dengan sendirinya setelah restart", bergerak);

  const hp2 = await sambung(hpId, token);
  cek(hp2 !== null, "HP tersambung lagi dengan token yang sama");
  if (!hp2) throw new Error("HP tidak bisa tersambung lagi");
  // clean session: langganan lama hilang, jadi HP berlangganan lagi (seperti PWA setelah sambung ulang).
  cek((await langganan(hp2, `kelas/${sesiId}/perangkat/${hpId}/perintah`, 1)) === 1, "HP berlangganan perintah lagi");
  await terbit(hp2, `kelas/${sesiId}/perangkat/${hpId}/telemetri`, telemetri({ seq: 0 }));
  let statusLagi = "";
  for (let i = 0; i < 30 && statusLagi !== "online"; i++) {
    statusLagi = (await api("GET", `/api/dosen/sesi/${sesiId}/perangkat`)).json?.devices?.[0]?.status ?? "";
    if (statusLagi !== "online") await tunggu(100);
  }
  cek(statusLagi === "online", "HP online lagi", statusLagi);

  langkah("7. Riwayat dan ekspor CSV");
  const riwayat = await api("GET", `/api/dosen/sesi/${sesiId}/riwayat?bucket_s=10`);
  const totalJendela = (riwayat.json?.buckets ?? []).reduce((a: number, b: any) => a + b.msgs, 0);
  cek(riwayat.status === 200 && totalJendela >= 3, "riwayat memuat jendela sebelum restart", totalJendela);
  const csv = await api("GET", `/api/dosen/sesi/${sesiId}/ekspor.csv`);
  const baris = csv.teks.trim().split(/\r?\n/);
  cek(csv.status === 200 && baris[0]!.startsWith("perangkat,jenis,t_detik"), "CSV berkepala kolom yang benar");
  cek(baris.length >= 4, "CSV memuat baris data", baris.length - 1);
  cek(!csv.teks.includes("Rina") && !csv.teks.includes(hpId), "CSV tanpa nama dan ID asli");

  langkah("7b. Skrip dosen (npm run virtual)");
  const skrip = (...argumen: string[]) =>
    new Promise<{ kode: number | null; teks: string }>((selesai) => {
      const anak = spawn(process.execPath, ["--import", "tsx", resolve(AKAR, "scripts/virtual.ts"), ...argumen], {
        cwd: AKAR,
        env: { ...process.env, TEACHER_PASSWORD: SANDI, PORT: String(PORT) },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let teks = "";
      anak.stdout.on("data", (b: Buffer) => (teks += b.toString()));
      anak.stderr.on("data", (b: Buffer) => (teks += b.toString()));
      anak.once("close", (kode) => selesai({ kode, teks })); // "close": keluaran sudah habis terbaca
    });
  const s1 = await skrip("status");
  cek(s1.kode === 0 && s1.teks.includes("Perangkat virtual: 20 (online 20)"), "skrip status: 20 virtual online", s1);
  const s2 = await skrip("hapus");
  cek(s2.kode === 0 && s2.teks.includes("20 perangkat virtual dihapus"), "skrip hapus", s2);
  await tunggu(1100); // batas laju buat/hapus: 1 per detik per sesi
  const s3 = await skrip("tambah", "5");
  cek(s3.kode === 0 && s3.teks.includes("5 perangkat virtual dibuat"), "skrip tambah 5", s3);
  const s4 = await skrip("sesi", "Kelas kedua");
  cek(s4.kode === 1 && s4.teks.includes("Masih ada sesi aktif"), "skrip sesi ditolak saat ada sesi aktif", s4);
  cek(![s1, s2, s3, s4].some((s) => s.teks.includes(SANDI)), "skrip tidak mencetak kata sandi");

  langkah("8. Dosen mengeluarkan HP");
  const keluar = await api("POST", `/api/dosen/perangkat/${hpId}/keluarkan`);
  cek(keluar.status === 204, "keluarkan → 204");
  cek(await tungguSampai(() => hp2.putus(), 5000), "koneksi HP diputus");
  cek(hp2.pesan.some((p) => p.isi?.type === "dikeluarkan"), "HP menerima perintah 'dikeluarkan' sebelum diputus");
  cek((await sambung(hpId, token)) === null, "token HP yang dikeluarkan ditolak");

  langkah("9. Sesi diakhiri lalu dihapus");
  cek((await api("POST", `/api/dosen/sesi/${sesiId}/akhiri`)).status === 200, "akhiri sesi → 200");
  cek((await api("DELETE", `/api/dosen/sesi/${sesiId}`)).status === 204, "hapus sesi → 204");
  cek((await api("GET", `/api/dosen/sesi/${sesiId}/perangkat`)).status === 404, "data sesi hilang → 404");
  const s5 = await skrip("sesi", "Kelas baru A");
  cek(s5.kode === 0 && /Sesi "Kelas baru A" dibuat\. Kode gabung: \w{6}/.test(s5.teks), "skrip sesi membuat sesi", s5);
  cek(!s5.teks.includes(SANDI), "skrip sesi tidak mencetak kata sandi");

  for (const k of [hp, hp2, proyektor]) k.c.end(true);
}

try {
  await utama();
} catch (galat) {
  gagal++;
  console.log(`\n✘ alur berhenti: ${galat instanceof Error ? galat.message : String(galat)}`);
} finally {
  await matikanPaksa();
  rmSync(folder, { recursive: true, force: true });
}
console.log(`\nHasil uji asap: ${lulus} lulus, ${gagal} gagal`);
process.exit(gagal === 0 ? 0 : 1);
