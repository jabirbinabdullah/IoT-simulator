<script setup lang="ts">
import { onMounted, onUnmounted, ref } from "vue";
import { alamatMqtt } from "./klien/alamat.js";
import { kalimatStatus } from "./klien/kalimat.js";
import { buatKlien, type Klien } from "./klien/klien-mqtt.js";
import { ambilKunciTab } from "./klien/satu-tab.js";
import type { SesiTersimpan } from "./sesi/simpanan.js";

const props = defineProps<{ sesi: SesiTersimpan }>();
const emit = defineEmits<{
  keluar: [deviceId: string, kalimat: string];
  namaDiganti: [deviceId: string, nama: string];
}>();

const status = ref<Parameters<typeof kalimatStatus>[0]>("menyambung");
let klien: Klien | undefined;
let lepasKunci: (() => void) | null = null;
let dilepas = false;

onMounted(async () => {
  const { device_id, session_id, token, mqtt_path, selisih_jam_ms } = props.sesi;
  const kunci = await ambilKunciTab(`kelas-iot:${device_id}`, navigator.locks);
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
});

onUnmounted(() => {
  dilepas = true;
  klien?.hentikan();
  lepasKunci?.();
});
</script>

<template>
  <h1>{{ sesi.session_title }}</h1>
  <p>Bergabung sebagai <strong>{{ sesi.nickname }}</strong></p>
  <p role="status">{{ kalimatStatus(status) }}</p>
</template>
