/**
 * Menjaga layar tetap menyala (Wake Lock), supaya sensor tidak berhenti. Peramban melepas
 * kuncinya sendiri saat halaman tersembunyi, jadi `minta()` dipanggil lagi saat tampil.
 */
interface Kunci {
  readonly released: boolean;
  release(): Promise<void>;
}

export interface ApiWakeLock {
  request(jenis: "screen"): Promise<Kunci>;
}

export interface LayarMenyala {
  minta(): void;
  lepas(): void;
}

/** `kabar(false)` = tidak bisa dijaga; layar menampilkan saran. */
export function buatLayarMenyala(api: ApiWakeLock | undefined, kabar: (menyala: boolean) => void): LayarMenyala {
  let kunci: Kunci | null = null;
  let diinginkan = false;
  let meminta = false;
  /** `minta()` datang selagi permintaan lama belum dijawab */
  let ulang = false;
  const buang = (k: Kunci) => void k.release().catch(() => {});

  const ambil = async (wakeLock: ApiWakeLock): Promise<void> => {
    meminta = true;
    ulang = false;
    let k: Kunci | null = null;
    try {
      k = await wakeLock.request("screen");
    } catch {
      // ditangani di bawah
    }
    meminta = false;
    // Sensor sudah berhenti selagi ditunggu.
    if (!diinginkan) {
      if (k) buang(k);
      return;
    }
    if (k && !k.released) {
      kunci = k;
      return kabar(true);
    }
    // Jawaban ini milik permintaan lama (mis. halaman sempat tersembunyi): coba sekali lagi.
    if (ulang) return ambil(wakeLock);
    kabar(false);
  };

  return {
    minta() {
      diinginkan = true;
      if (!api) return kabar(false);
      if (meminta) ulang = true;
      else if (!kunci || kunci.released) void ambil(api);
    },
    lepas() {
      diinginkan = false;
      if (kunci) buang(kunci);
      kunci = null;
    },
  };
}
