<script setup lang="ts">
import type { Aktivitas, HasilJendela } from "@iot/shared";
import { onMounted, onUnmounted, ref, shallowRef } from "vue";
import { jamMeleset } from "./gabung/kirim-gabung.js";
import { alamatMqtt } from "./klien/alamat.js";
import { kalimatStatus } from "./klien/kalimat.js";
import { buatKlien, type Klien } from "./klien/klien-mqtt.js";
import { ambilKunciTab } from "./klien/satu-tab.js";
import { pembacaBaterai, type NavigatorBaterai } from "./sensor/baterai.js";
import { mintaIzin, type ApiGerak } from "./sensor/izin.js";
import { buatLayarMenyala } from "./sensor/layar-menyala.js";
import { buatPengendali, type KeadaanSensor, type Pengendali } from "./sensor/pengendali.js";
import { sumberGerak, type SumberSensor } from "./sensor/sumber.js";
import type { SesiTersimpan } from "./sesi/simpanan.js";

const props = defineProps<{ sesi: SesiTersimpan }>();
const emit = defineEmits<{
  keluar: [deviceId: string, kalimat: string];
  namaDiganti: [deviceId: string, nama: string];
}>();

const status = ref<Parameters<typeof kalimatStatus>[0]>("menyambung");
const KALIMAT_SENSOR: Record<KeadaanSensor, string> = {
  izin: "Sensor belum dinyalakan.",
  menunggu: "Menunggu data sensor…",
  aktif: "Sensor aktif.",
  latar: "Sensor dijeda.",
  penonton: "Tidak ada data sensor. Kamu ikut sebagai penonton.",
};
const KALIMAT_AKTIVITAS: Record<Aktivitas, string> = {
  diam: "Diam",
  jalan: "Jalan",
  lari: "Lari",
  lompat: "Lompat",
  tidak_diketahui: "Tidak dikenali",
};

const sensor = ref<KeadaanSensor>("izin");
/** ada sesudah klien dibuat; tombol sensor baru tampil saat itu */
const pengendali = shallowRef<Pengendali>();
const terakhir = shallowRef<HasilJendela>();
const langkah = ref(0);
const saranLayar = ref(false);

let klien: Klien | undefined;
let lepasKunci: (() => void) | null = null;
let dilepas = false;

async function pilihSumber(): Promise<SumberSensor> {
  if (import.meta.env.DEV) {
    const { aktivitasTiruan, sumberTiruan } = await import("./sensor/tiruan.js");
    const aktivitas = aktivitasTiruan(location.search);
    if (aktivitas) return sumberTiruan(aktivitas);
  }
  return sumberGerak(window, { epoch: Date.now, halaman: () => performance.now() });
}

// Dipanggil langsung oleh ketukan: iOS menolak permintaan izin di luar ketukan.
function nyalakanSensor(): void {
  void pengendali.value?.nyalakan(mintaIzin(window.DeviceMotionEvent as ApiGerak | undefined));
}

function hentikanSensor(): void {
  pengendali.value?.hentikan();
  pengendali.value = undefined;
}

onMounted(async () => {
  const { device_id, session_id, token, mqtt_path, selisih_jam_ms } = props.sesi;
  const kunci = await ambilKunciTab(`kelas-iot:${device_id}`, navigator.locks);
  const sumber = await pilihSumber();
  if (dilepas) return kunci?.();
  if (!kunci) return void (status.value = "tab_lain");
  lepasKunci = kunci;
  klien = buatKlien({
    url: alamatMqtt(location.href, mqtt_path),
    sesiId: session_id,
    deviceId: device_id,
    token,
    selisihJamMs: selisih_jam_ms,
    pada: {
      keadaan: (k) => (status.value = k),
      selesai: (alasan) => {
        hentikanSensor();
        // "rusak" adalah bug aplikasi, bukan akhir sesi: simpanan dibiarkan.
        if (alasan === "rusak") status.value = alasan;
        else emit("keluar", device_id, kalimatStatus(alasan));
      },
      pesan: (p) => {
        if (p.jenis === "perintah" && p.pesan.type === "nama_diganti") {
          emit("namaDiganti", device_id, p.pesan.nickname);
        }
      },
    },
  });
  pengendali.value = buatPengendali({
    sumber,
    klien,
    halaman: {
      tersembunyi: () => document.hidden,
      pantau(berubah) {
        document.addEventListener("visibilitychange", berubah);
        return () => document.removeEventListener("visibilitychange", berubah);
      },
    },
    bacaBaterai: pembacaBaterai(navigator as NavigatorBaterai),
    // Hanya ada di HTTPS atau localhost.
    layar: buatLayarMenyala("wakeLock" in navigator ? navigator.wakeLock : undefined, (menyala) => {
      saranLayar.value = !menyala;
    }),
    pada: {
      keadaan: (k) => {
        sensor.value = k;
        if (k !== "aktif") terakhir.value = undefined;
      },
      hasil: (h) => {
        terakhir.value = h;
        langkah.value += h.telemetri.steps;
      },
    },
  });
});

onUnmounted(() => {
  dilepas = true;
  hentikanSensor();
  klien?.hentikan();
  lepasKunci?.();
});
</script>

<template>
  <h1>{{ sesi.session_title }}</h1>
  <p>Bergabung sebagai <strong>{{ sesi.nickname }}</strong></p>
  <p role="status">{{ kalimatStatus(status) }}</p>
  <p v-if="jamMeleset(sesi.selisih_jam_ms)" class="galat">
    Periksa jam HP: saat bergabung jamnya meleset sehari atau lebih, sehingga data sensor ditolak.
  </p>
  <template v-if="pengendali">
    <p role="status">{{ KALIMAT_SENSOR[sensor] }}</p>
    <button v-if="sensor === 'izin' || sensor === 'penonton'" type="button" @click="nyalakanSensor">
      {{ sensor === "izin" ? "Nyalakan sensor" : "Coba lagi" }}
    </button>
    <p v-if="saranLayar && (sensor === 'menunggu' || sensor === 'aktif')">Jaga layar tetap menyala.</p>
    <dl v-if="sensor !== 'izin' && sensor !== 'penonton'">
      <dt>Aktivitas</dt>
      <dd>{{ terakhir ? KALIMAT_AKTIVITAS[terakhir.telemetri.activity] : "–" }}</dd>
      <dt>Langkah</dt>
      <dd>{{ langkah }}</dd>
    </dl>
  </template>
</template>
