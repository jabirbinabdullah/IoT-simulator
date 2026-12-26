/** Alamat WebSocket broker: host yang sama dengan halaman; https → wss. */
export function alamatMqtt(halaman: string, path: string): string {
  const url = new URL(path, halaman);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url.href;
}
