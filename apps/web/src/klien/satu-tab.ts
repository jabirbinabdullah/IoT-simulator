/**
 * Satu tab aktif per perangkat (Web Locks). Tab yang digandakan ikut menyalin sessionStorage,
 * dan dua klien ber-ID sama akan saling memutus terus-menerus.
 *
 * Hasil: fungsi pelepas kunci, atau null bila tab lain memegangnya. Bila API-nya tidak ada
 * (bukan HTTPS/localhost) atau menolak, jalan tanpa kunci.
 */
export function ambilKunciTab(nama: string, locks: LockManager | undefined): Promise<(() => void) | null> {
  const tanpaKunci = () => {};
  if (!locks) return Promise.resolve(tanpaKunci);
  return new Promise((jawab) => {
    locks
      .request(nama, { ifAvailable: true }, (kunci) => {
        if (!kunci) return jawab(null);
        // Kunci dipegang selama janji ini belum selesai.
        return new Promise<void>((lepas) => jawab(() => lepas()));
      })
      .catch(() => jawab(tanpaKunci));
  });
}
