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
 * Server, HTTP, dan klien MQTT tiruan ada di bantu-uji.ts.
 */
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { AKAR, buatLingkungan, langganan, lingkunganTanpaProxy, terbit, tunggu, tungguSampai } from "./bantu-uji.js";

const u = await buatLingkungan("iot-uji-asap-");
const { api, sambung, nyalakan, matikanPaksa, port: PORT, asal: ASAL, folder, sandi: SANDI } = u;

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
  console.log(`Uji asap: server di ${ASAL}, DB sementara di ${folder}`);

  langkah("1. Server menyala");
  await nyalakan();
  const info = await api("GET", "/api/info");
  cek(info.status === 200 && info.json.session_title === null, "GET /api/info 200, belum ada sesi", info.json);

  langkah("2. Dosen login dan membuat sesi");
  cek((await api("POST", "/api/dosen/login", { password: "salah-" + SANDI })).status === 401, "sandi salah → 401");
  cek((await api("POST", "/api/dosen/login", { password: SANDI })).status === 204 && u.adaCookie(), "sandi benar → 204 + cookie");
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
  cek(proyektor !== null, "proyektor tersambung", { galat: u.galatMqtt(), kunci: Object.keys(mon.json ?? {}) });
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
  u.lupakanCookie();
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
        env: lingkunganTanpaProxy({ TEACHER_PASSWORD: SANDI, PORT: String(PORT) }),
        stdio: ["ignore", "pipe", "pipe"],
      });
      // Batas waktu: skrip yang macet dimatikan, supaya uji asap tidak menggantung (review 4.5, S2).
      const pewaktu = setTimeout(() => anak.kill("SIGKILL"), 30_000);
      const matikanAnak = () => anak.kill("SIGKILL"); // bila uji dihentikan di tengah jalan
      process.once("exit", matikanAnak);
      let teks = "";
      anak.stdout.on("data", (b: Buffer) => (teks += b.toString()));
      anak.stderr.on("data", (b: Buffer) => (teks += b.toString()));
      anak.once("close", (kode) => {
        clearTimeout(pewaktu);
        process.off("exit", matikanAnak);
        selesai({ kode, teks }); // "close": keluaran sudah habis terbaca
      });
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
  await u.bersihkan();
}
console.log(`\nHasil uji asap: ${lulus} lulus, ${gagal} gagal`);
process.exit(gagal === 0 ? 0 : 1);
