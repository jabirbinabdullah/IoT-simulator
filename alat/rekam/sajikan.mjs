// Menyajikan hanya rekam.html di 127.0.0.1:3300, dipakai lewat `tailscale serve` (HTTPS).
// Tidak menerima kiriman apa pun. Cara pakai: docs/rencana-5.7a.md.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";

const halaman = readFileSync(new URL("./rekam.html", import.meta.url));

createServer((req, res) => {
  if (req.method !== "GET" || req.url !== "/rekam") return res.writeHead(404).end();
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }).end(halaman);
}).listen(Number(process.env.PORT ?? 3300), "127.0.0.1");
