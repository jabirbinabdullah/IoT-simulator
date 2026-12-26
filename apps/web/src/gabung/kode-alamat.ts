/** Kode join dari bagian "#k=KODE" pada alamat (isi QR). Fragmen tidak ikut terkirim ke server. */
import { kodeJoin } from "@iot/shared";

export function kodeDariAlamat(hash: string): string | null {
  const mentah = new URLSearchParams(hash.slice(1)).get("k");
  if (mentah === null) return null;
  const hasil = kodeJoin.safeParse(mentah);
  // "" = ada kode tetapi rusak; dibedakan dari alamat tanpa kode.
  return hasil.success ? hasil.data : "";
}
