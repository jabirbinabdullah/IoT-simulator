/**
 * Konstanta bersama untuk server, HP, dan simulator.
 * Semua angka "ajaib" dikumpulkan di sini agar mudah ditemukan, diubah,
 * dan didiskusikan di kelas.
 */

/** Versi skema pesan. Dinaikkan bila bentuk pesan berubah. */
export const VERSI_SKEMA = 1;

/** Ukuran maksimum payload pesan dari perangkat (byte). Lebih besar → ditolak. */
export const UKURAN_MAKS_PAYLOAD = 1024;

/** Gravitasi standar bumi (m/s²). Dipakai untuk mengubah m/s² menjadi satuan g. */
export const G = 9.80665;

/** Daftar aktivitas hasil klasifikasi edge. */
export const AKTIVITAS = ["diam", "jalan", "lari", "lompat", "tidak_diketahui"] as const;
export type Aktivitas = (typeof AKTIVITAS)[number];

// ---------------------------------------------------------------------------
// Jendela edge
// ---------------------------------------------------------------------------

/** Panjang jendela edge bawaan (ms): HP meringkas data setiap 2 detik. */
export const JENDELA_MS = 2000;
/** Batas panjang jendela yang diterima server (ms). */
export const JENDELA_MIN_MS = 500;
export const JENDELA_MAKS_MS = 5000;

/**
 * Batas waktu yang masuk akal (ms epoch) = 1 Januari 2100. Timestamp di atas ini pasti rusak
 * atau dipalsukan (review keamanan 2.9, C5).
 */
export const WAKTU_MAKS = 4_102_444_800_000;

/**
 * Penjaga masukan edge (review 2.9). Sampel yang melanggar dibuang dan dihitung di `dibuang`.
 */
export const BATAS_SAMPEL = {
  /**
   * |x|, |y|, |z| maksimal (m/s²). Sensor HP biasanya hanya sampai ±16 g ≈ 157 m/s².
   * Nilai raksasa membuat |a| menjadi Infinity dan merusak detektor (BUG-1).
   */
  nilai_maks_ms2: 1000,
  /** sampel maksimal per jendela, supaya memori dan DFT tetap ringan (C3) */
  maks_per_jendela: 1000,
  /**
   * Jendela dengan sampel lebih sedikit dari ini tidak dikirim (mis. sisa jendela sebelum
   * layar mati), karena ringkasannya menyesatkan. Sama dengan syarat minimal frekuensi dominan.
   */
  min_per_jendela: 8,
} as const;

/**
 * Jarak minimal antar lompatan yang masuk akal (ms) untuk batas kewajaran `jumps` di telemetri.
 * 300 ms (±3,3 lompatan/detik) masih memberi ruang untuk lompat tali yang cepat.
 */
export const JARAK_MIN_LOMPAT_MS = 300;

/**
 * Perkiraan ukuran satu sampel mentah bila dikirim apa adanya sebagai JSON,
 * mis. {"t":1764480000000,"x":0.12,"y":9.7,"z":0.31} ≈ 48 byte.
 * Dipakai untuk menghitung `bytes_raw` → penghematan bandwidth berkat edge.
 */
export const BYTES_PER_SAMPEL_MENTAH = 48;

// ---------------------------------------------------------------------------
// Ambang klasifikasi aktivitas (draf; dikalibrasi dengan HP asli di Fase 5)
// Urutan pengecekan: lompat → diam → lari → jalan → tidak_diketahui
// ---------------------------------------------------------------------------

export const AMBANG = {
  lompat: {
    /** fase melayang: |a| di bawah nilai ini (satuan g) */
    melayang_g: 0.4,
    /** pendaratan: |a| di atas nilai ini (satuan g) */
    puncak_g: 2.0,
    /**
     * fase melayang minimal (ms). Lembah sinyal lari + derau bisa sesaat turun di bawah
     * 0,4 g, tetapi tidak selama ini; lompatan sungguhan melayang ±300–500 ms.
     */
    melayang_min_ms: 100,
    /** batas waktu menunggu puncak pendaratan setelah melayang berakhir (ms) */
    tunggu_mendarat_ms: 400,
  },
  diam: {
    /** std |a| di bawah nilai ini (m/s²) → diam */
    std_maks: 0.6,
  },
  lari: {
    /** frekuensi dominan minimal (Hz) */
    frek_min: 2.3,
    /** std |a| minimal (m/s²) */
    std_min: 3.0,
  },
  jalan: {
    frek_min: 1.2,
    frek_maks: 2.3,
    std_min: 0.8,
  },
  irama: {
    /**
     * syarat tambahan jalan/lari: gerak harus berirama (dom_kejelasan minimal ini).
     * Sinyal sintetis: jalan/lari ≥ 0,85, HP dikocok ≤ 0,08.
     */
    kejelasan_min: 0.5,
  },
} as const;

/**
 * Skala untuk menghitung `confidence` (seberapa jauh fitur dari ambang).
 * Skor margin satu syarat = (nilai − ambang) ÷ skala, dibatasi ke [−1, 1].
 * Contoh: std 1,8 dengan ambang jalan 0,8 dan skala 0,8 → skor 1 (jauh dari batas).
 */
export const SKALA_KEYAKINAN = {
  /** m/s²; diam memakai ambangnya sendiri (0,6) */
  std_diam: 0.6,
  std_jalan: 0.8,
  /** 1 m/s² (bukan ambangnya, 3,0): lari khas std ±3,5 sudah jelas berbeda dari jalan */
  std_lari: 1.0,
  /** Hz */
  frek: 0.5,
  /** tanpa satuan (0–1) */
  kejelasan: 0.5,
  /** satuan g */
  melayang_g: 0.4,
  puncak_g: 2.0,
} as const;

/**
 * Ambang penghitung langkah (draf; dikalibrasi dengan HP asli di Fase 5).
 * Satu langkah = |a| naik melewati `dasar + naik_ms2`, lalu harus turun lagi di bawah
 * `dasar` sebelum langkah berikutnya bisa dihitung (histeresis).
 */
export const AMBANG_LANGKAH = {
  /** puncak harus lebih tinggi dari garis dasar sebesar ini (m/s²) */
  naik_ms2: 1.2,
  /** jarak minimal antar langkah (ms) → paling banyak 4 langkah per detik */
  jarak_min_ms: 250,
  /** konstanta waktu rata-rata bergerak untuk garis dasar |a| (ms) */
  tau_dasar_ms: 1500,
} as const;

// ---------------------------------------------------------------------------
// Kode join sesi
// ---------------------------------------------------------------------------

/** Alfabet kode join: tanpa 0/O/1/I/L agar tidak tertukar saat dibaca. */
export const ALFABET_KODE = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const PANJANG_KODE = 6;

// ---------------------------------------------------------------------------
// Frekuensi dominan (fitur edge)
// ---------------------------------------------------------------------------

/**
 * Rentang dan resolusi pencarian frekuensi dominan gerakan (Hz).
 * 0,5–5 Hz mencakup jalan (±1,8 Hz) dan lari (±2,8 Hz). Langkah 0,1 Hz cukup halus
 * untuk membedakan keduanya dan tetap ringan dihitung di HP (46 titik per jendela).
 */
export const FREK_DOMINAN = {
  min_hz: 0.5,
  maks_hz: 5,
  langkah_hz: 0.1,
} as const;
