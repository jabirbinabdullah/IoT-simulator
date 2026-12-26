/**
 * Sumber sensor tiruan untuk server pengembangan: `?tiruan=jalan`. Hanya dimuat bila
 * `import.meta.env.DEV`, jadi tidak ikut build produksi.
 */
import { AKTIVITAS_SINTETIS, buatSinyal, type AktivitasSintetis } from "@iot/shared";
import type { SumberSensor } from "./sumber.js";

/** Diulang terus. 10 detik berisi putaran utuh tiap aktivitas, jadi sambungannya mulus. */
const PUTARAN_MS = 10_000;
const SELANG_MS = 50;

export function aktivitasTiruan(pencarian: string): AktivitasSintetis | null {
  const nilai = new URLSearchParams(pencarian).get("tiruan");
  return AKTIVITAS_SINTETIS.find((a) => a === nilai) ?? null;
}

export function sumberTiruan(aktivitas: AktivitasSintetis): SumberSensor {
  const { sampel } = buatSinyal({ aktivitas, durasi_ms: PUTARAN_MS });
  return {
    mulai(terima) {
      const awal = Date.now();
      let i = 0;
      const pewaktu = setInterval(() => {
        const lewat = Date.now() - awal;
        for (;;) {
          const s = sampel[i % sampel.length]!;
          const t = Math.floor(i / sampel.length) * PUTARAN_MS + s.t;
          if (t > lewat) return;
          terima({ ...s, t: awal + t });
          i++;
        }
      }, SELANG_MS);
      return () => clearInterval(pewaktu);
    },
  };
}
