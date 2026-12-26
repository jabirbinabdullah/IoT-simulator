/**
 * Level baterai 0–1 untuk pipeline, atau null bila tidak didukung (iOS, Firefox). Dibaca di
 * belakang supaya tidak menunda ketukan izin sensor. Pembulatan kasar ada di PipelineEdge.
 */
export interface NavigatorBaterai {
  /** objek yang dikembalikan memperbarui `level`-nya sendiri */
  getBattery?: () => Promise<{ readonly level: number }>;
}

export function pembacaBaterai(nav: NavigatorBaterai): () => number | null {
  let baterai: { readonly level: number } | null = null;
  try {
    nav.getBattery?.().then(
      (b) => (baterai = b),
      () => {},
    );
  } catch {
    // tetap null
  }
  return () => baterai?.level ?? null;
}
