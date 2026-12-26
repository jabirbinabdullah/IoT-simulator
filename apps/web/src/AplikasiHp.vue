<script setup lang="ts">
import { onMounted, onUnmounted, shallowRef } from "vue";
import LayarGabung from "./LayarGabung.vue";
import LayarSesi from "./LayarSesi.vue";
import { kodeDariAlamat } from "./gabung/kode-alamat.js";
import type { HasilGabung } from "./gabung/kirim-gabung.js";
import { buatSimpanan, gantiNama, hapusMilik, pilihLayar, type SesiTersimpan } from "./sesi/simpanan.js";

const simpanan = buatSimpanan(() => window.sessionStorage);
const kodeAlamat = shallowRef(kodeDariAlamat(location.hash));
const sesi = shallowRef<SesiTersimpan | null>(pilihLayar(kodeAlamat.value, simpanan.baca()));

/** kenapa sesi sebelumnya berakhir; tampil di layar gabung */
const pesanKeluar = shallowRef("");

function keluar(deviceId: string, kalimat: string): void {
  hapusMilik(simpanan, deviceId);
  if (sesi.value?.device_id !== deviceId) return;
  pesanKeluar.value = kalimat;
  sesi.value = null;
}

function namaDiganti(deviceId: string, nama: string): void {
  gantiNama(simpanan, deviceId, nama);
  if (sesi.value?.device_id === deviceId) sesi.value = { ...sesi.value, nickname: nama };
}

// QR kelas baru yang dibuka di tab yang sama hanya mengganti "#k=", tanpa memuat ulang halaman.
function alamatBerubah(): void {
  pesanKeluar.value = "";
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
  pesanKeluar.value = "";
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
    <LayarSesi
      v-if="sesi"
      :key="sesi.device_id"
      :sesi="sesi"
      @keluar="keluar"
      @nama-diganti="namaDiganti"
    />
    <LayarGabung v-else :kode-awal="kodeAlamat" :pesan-awal="pesanKeluar" @berhasil="berhasil" />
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
