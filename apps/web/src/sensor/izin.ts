/**
 * Izin sensor gerak. Hanya iOS yang punya `DeviceMotionEvent.requestPermission`; di Android dan
 * laptop sensor langsung bisa didengarkan.
 *
 * Panggil langsung di ketukan tombol, tanpa `await` sebelumnya: iOS menolak permintaan yang
 * datang di luar ketukan.
 */
export interface ApiGerak {
  requestPermission?: () => Promise<string>;
}

export type HasilIzin = "diberikan" | "ditolak";

export async function mintaIzin(api: ApiGerak | undefined): Promise<HasilIzin> {
  if (!api?.requestPermission) return "diberikan";
  try {
    return (await api.requestPermission()) === "granted" ? "diberikan" : "ditolak";
  } catch {
    return "ditolak";
  }
}
