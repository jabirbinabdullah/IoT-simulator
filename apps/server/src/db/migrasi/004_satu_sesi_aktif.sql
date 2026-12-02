-- Migrasi 004: paling banyak SATU sesi aktif (keputusan lead 3.3, perbaikan review 3.3 Q2).
-- Sebelumnya aturan ini hanya dijaga urutan kode di rute dosen. Indeks unik parsial ini
-- membuat database sendiri menolak sesi aktif kedua, apa pun jalur kodenya.

-- Database lama mungkin sudah punya lebih dari satu sesi aktif. Sisakan yang terbaru
-- (urutan sama dengan repositori.sesiAktifTerbaru); sisanya ditandai selesai.
UPDATE sesi
SET status = 'selesai', selesai_pada = COALESCE(selesai_pada, dibuat_pada)
WHERE status = 'aktif'
  AND rowid <> (
    SELECT rowid FROM sesi WHERE status = 'aktif'
    ORDER BY dibuat_pada DESC, rowid DESC LIMIT 1
  );

CREATE UNIQUE INDEX satu_sesi_aktif ON sesi (status) WHERE status = 'aktif';
