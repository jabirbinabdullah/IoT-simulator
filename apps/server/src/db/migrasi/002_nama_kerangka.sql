-- Migrasi 002: keunikan nama memakai "kerangka" nama (disetujui lead project, 01-12-2026,
-- review keamanan 3.2 T2). Kerangka dihitung oleh keamanan/nama.ts (kerangkaNama) di dalam
-- repositori, jadi pemanggil tidak bisa lupa mengisinya. UNIQUE di DB menutup celah dua join
-- yang hampir bersamaan dengan nama yang tampak sama ("Budi" dan "Budı").

ALTER TABLE perangkat ADD COLUMN nama_kerangka TEXT NOT NULL DEFAULT '';

-- Baris lama tidak bisa dihitung kerangkanya dengan SQL. Isi dengan nilai unik per baris
-- supaya indeks UNIQUE bisa dibuat; data lama terhapus sendiri oleh retensi 7 hari.
UPDATE perangkat SET nama_kerangka = 'lama:' || id;

CREATE UNIQUE INDEX perangkat_sesi_kerangka ON perangkat (sesi_id, nama_kerangka);
