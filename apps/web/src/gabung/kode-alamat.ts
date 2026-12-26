/** Kode join dari bagian "#k=KODE" pada alamat (isi QR). Fragmen tidak ikut terkirim ke server. */
import { kodeJoin } from "@iot/shared";

export function kodeDariAlamat(hash: string): string | null {
  const hasil = kodeJoin.safeParse(new URLSearchParams(hash.slice(1)).get("k"));
  return hasil.success ? hasil.data : null;
}
