/**
 * Daftar awal kata kasar untuk saringan nama panggilan (B4). Sengaja pendek (±60 kata):
 * Indonesia, Jawa, Sunda, dan Inggris. Dosen tetap bisa mengganti nama lewat panel
 * (PATCH /api/dosen/perangkat/{id}) untuk kasus yang lolos.
 *
 * Kata ditulis dalam bentuk dasar huruf kecil. Sebelum dipakai, kata dan nama sama-sama
 * diubah ke "bentuk saring" (lihat nama.ts): angka-mirip-huruf dipetakan (k0nt0l → kontol)
 * dan huruf berulang diringkas (anjiiing → anjing).
 *
 * Dua kelompok, untuk menghindari salah tangkap (mis. "asu" di dalam "Pasundan"):
 *  - SUBSTRING: kata panjang/khas, ditolak di mana pun letaknya, termasuk tanpa spasi
 *    ("budikontol") atau dengan pemisah ("k.o.n.t.o.l").
 *  - UTUH: kata pendek yang sering muncul di dalam kata wajar, hanya ditolak bila berdiri
 *    sendiri sebagai satu kata ("asu", "Budi Asu") atau bila seluruh nama hanya kata itu.
 */

export const KATA_KASAR_SUBSTRING: readonly string[] = [
  // Indonesia / daerah
  "anjing", "bangsat", "bajingan", "kontol", "memek", "ngentot", "jembut", "pelacur",
  "lonte", "sundal", "goblok", "goblog", "keparat", "brengsek", "kampret", "jancok",
  "jancuk", "dancok", "pukimak", "colmek", "bencong", "pepek", "bangke", "bacot", "ngewe",
  // Inggris
  "fuck", "shit", "bitch", "asshole", "faggot", "nigger", "nigga", "whore", "retard",
  "pussy", "porn", "bastard", "dildo", "penis", "vagina",
];

export const KATA_KASAR_UTUH: readonly string[] = [
  // Indonesia / daerah
  "asu", "tai", "taik", "tahi", "babi", "perek", "entot", "bego", "tolol", "idiot", "peler",
  "titit", "puki", "kimak", "coli", "itil", "banci", "monyet", "celeng", "kehed", "cok",
  "jablay", "tempik",
  // Inggris
  "dick", "cock", "slut", "sex", "rape", "nazi", "hitler", "cunt", "twat", "anal",
];
