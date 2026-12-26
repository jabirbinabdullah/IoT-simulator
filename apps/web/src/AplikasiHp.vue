<script setup lang="ts">
import { onMounted, onUnmounted, shallowRef } from "vue";
import LayarGabung from "./LayarGabung.vue";
import { kodeDariAlamat } from "./gabung/kode-alamat.js";
import type { HasilGabung } from "./gabung/kirim-gabung.js";
import { buatSimpanan, pilihLayar, type SesiTersimpan } from "./sesi/simpanan.js";

const simpanan = buatSimpanan(() => window.sessionStorage);
const kodeAlamat = shallowRef(kodeDariAlamat(location.hash));
const sesi = shallowRef<SesiTersimpan | null>(pilihLayar(kodeAlamat.value, simpanan.baca()));

// QR kelas baru yang dibuka di tab yang sama hanya mengganti "#k=", tanpa memuat ulang halaman.
function alamatBerubah(): void {
  kodeAlamat.value = kodeDariAlamat(location.hash);
  sesi.value = pilihLayar(kodeAlamat.value, simpanan.baca());
}
onMounted(() => window.addEventListener("hashchange", alamatBerubah));
onUnmounted(() => window.removeEventListener("hashchange", alamatBerubah));

function berhasil(
  { kode, jawaban, selisihJamMs }: Extract<HasilGabung, { ok: true }>,
  alamatSaatKirim: string | null,
): void {
  const { server_time: _, ...isi } = jawaban;
  const baru: SesiTersimpan = { ...isi, code: kode, selisih_jam_ms: selisihJamMs };
  simpanan.simpan(baru);
  // Kode di alamat disamakan dengan yang dipakai, supaya muat ulang tidak membuka layar gabung
  // lagi (dan membuat perangkat baru) bila kodenya diketik sendiri. Bila alamat sudah diganti
  // selagi menunggu, alamat baru itu dibiarkan.
  if (kodeAlamat.value === alamatSaatKirim) {
    history.replaceState(null, "", `#k=${kode}`);
    kodeAlamat.value = kode;
  }
  sesi.value = pilihLayar(kodeAlamat.value, baru);
}
</script>

<template>
  <main>
    <template v-if="sesi">
      <h1>{{ sesi.session_title }}</h1>
      <p role="status">Bergabung sebagai <strong>{{ sesi.nickname }}</strong></p>
      <p>Langkah berikutnya sedang dibangun.</p>
    </template>
    <LayarGabung v-else :kode-awal="kodeAlamat" @berhasil="berhasil" />
  </main>
</template>

<!-- Gaya sementara; gaya akhir diajukan sebelum 5.5. Mode gelap dari meta color-scheme. -->
<style>
body { font-family: system-ui, sans-serif; margin: 0; padding: 1rem; }
main { max-width: 24rem; margin: 0 auto; overflow-wrap: anywhere; }
form { display: flex; flex-direction: column; gap: 0.5rem; }
input, button { font: inherit; min-height: 2.75rem; padding: 0 0.75rem; }
input[aria-invalid="true"] { border: 2px solid #d33; }
.galat { border-left: 4px solid #d33; padding-left: 0.75rem; }
</style>
