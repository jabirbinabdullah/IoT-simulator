/**
 * Status "kunci join" per sesi, disimpan di memori (keputusan lead 02-12-2026, rencana 3.3).
 * Server di-restart = semua kunci terbuka lagi. Dipakai rute dosen (mengunci/membuka) dan
 * rute join di 3.4 (menolak join ke sesi yang terkunci).
 */
export class StatusJoin {
  private readonly terkunciSet = new Set<string>();

  terkunci(sesiId: string): boolean {
    return this.terkunciSet.has(sesiId);
  }

  atur(sesiId: string, kunci: boolean): void {
    if (kunci) this.terkunciSet.add(sesiId);
    else this.terkunciSet.delete(sesiId);
  }

  /** Dipanggil saat sesi berakhir atau dihapus, supaya ingatan tidak menumpuk. */
  lupakan(sesiId: string): void {
    this.terkunciSet.delete(sesiId);
  }
}
