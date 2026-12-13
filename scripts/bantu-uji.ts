/**
 * Fungsi bantu bersama untuk uji asap (uji-asap.ts) dan uji beban (uji-beban.ts): server
 * SUNGGUHAN sebagai proses terpisah dengan database sementara, HTTP dosen, dan klien MQTT tiruan.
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

export const AKAR = fileURLToPath(new URL("../", import.meta.url));
const MAIN = resolve(AKAR, "apps/server/src/main.ts");

export const tunggu = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function tungguSampai(cek: () => boolean, ms = 5000): Promise<boolean> {
  const batas = Date.now() + ms;
  while (Date.now() < batas) {
    if (cek()) return true;
    await tunggu(100);
  }
  return cek();
}

export interface Klien {
  c: MqttClient;
  pesan: Array<{ topic: string; isi: any }>;
  putus: () => boolean;
}

export const terbit = (k: Klien, topik: string, isi: unknown, qos: 0 | 1 = 0) =>
  new Promise<void>((selesai) => k.c.publish(topik, JSON.stringify(isi), { qos }, () => selesai()));

export const langganan = (k: Klien, topik: string, qos: 0 | 1 = 0) =>
  new Promise<number>((selesai) =>
    k.c.subscribe(topik, { qos }, (_e, _s, paket) => selesai((paket as { granted?: number[] })?.granted?.[0] ?? -1)),
  );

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

export async function buatLingkungan(awalan: string) {
  const folder = mkdtempSync(join(tmpdir(), awalan));
  const lokasiDb = join(folder, "kelas.sqlite");
  const sandi = randomBytes(24).toString("hex");
  const port = await portBebas();
  const asal = `http://localhost:${port}`;
  let server: ChildProcess | null = null;
  let cookie = "";
  let galatTerakhir = "";

  /** `padaBaris` menerima tiap baris log server (bila diperlukan). */
  async function nyalakan(padaBaris?: (baris: string) => void): Promise<void> {
    const anak = spawn(process.execPath, ["--import", "tsx", MAIN], {
      cwd: AKAR,
      env: {
        ...process.env,
        TEACHER_PASSWORD: sandi,
        PORT: String(port),
        HOST: "127.0.0.1",
        DB_PATH: lokasiDb,
        PUBLIC_URL: "",
        SIMPAN_VIRTUAL: "0",
        RETENTION_DAYS: "7",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    server = anak;
    let ekor = "";
    let sisa = "";
    const terima = (b: Buffer) => {
      const teks = b.toString();
      ekor = (ekor + teks).slice(-2000);
      if (!padaBaris) return;
      const baris = (sisa + teks).split("\n");
      sisa = baris.pop() ?? "";
      baris.forEach(padaBaris);
    };
    anak.stdout?.on("data", terima);
    anak.stderr?.on("data", terima);
    const batas = Date.now() + 30_000;
    while (Date.now() < batas) {
      if (anak.exitCode !== null) throw new Error(`server berhenti saat menyala:\n${ekor}`);
      try {
        const r = await fetch(`${asal}/api/info`);
        if (r.ok) return;
      } catch {
        // belum siap
      }
      await tunggu(200);
    }
    throw new Error(`server tidak siap dalam 30 dtk:\n${ekor}`);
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

  async function api(method: string, path: string, body?: unknown): Promise<{ status: number; json: any; teks: string }> {
    const headers: Record<string, string> = { origin: asal };
    if (cookie) headers.cookie = cookie;
    if (body !== undefined) headers["content-type"] = "application/json";
    const r = await fetch(`${asal}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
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

  /** `padaPesan` menggantikan penyimpanan pesan di `Klien.pesan` (untuk beban besar). */
  function sambung(username: string, password: string, padaPesan?: (topic: string, b: Buffer) => void): Promise<Klien | null> {
    return new Promise((selesai) => {
      const c = mqtt.connect(`ws://127.0.0.1:${port}/mqtt`, {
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
        if (padaPesan) return padaPesan(topic, b);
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

  return {
    folder,
    lokasiDb,
    sandi,
    port,
    asal,
    nyalakan,
    matikanPaksa,
    api,
    sambung,
    /** PID proses server yang sedang menyala. */
    pid: () => server?.pid,
    /** lupakan cookie dosen (mis. setelah server dinyalakan ulang) */
    lupakanCookie: () => void (cookie = ""),
    adaCookie: () => cookie !== "",
    galatMqtt: () => galatTerakhir,
    bersihkan: async () => {
      await matikanPaksa();
      rmSync(folder, { recursive: true, force: true });
    },
  };
}
