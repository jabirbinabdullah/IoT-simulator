/** Antrean jendela selama terputus, hanya di memori. Penuh: yang tertua dibuang. */
export const MAKS_ANTREAN = 30;

export class Antrean<T> {
  private isi: T[] = [];

  tambah(x: T): void {
    this.isi.push(x);
    if (this.isi.length > MAKS_ANTREAN) this.isi.shift();
  }

  /** Keluarkan yang tertua; undefined bila kosong. */
  ambil(): T | undefined {
    return this.isi.shift();
  }
}
