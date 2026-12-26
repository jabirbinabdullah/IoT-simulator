<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { PANJANG_KODE } from "@iot/shared";
import { ambilJudulSesi, kirimGabung, type Bidang, type HasilGabung } from "./gabung/kirim-gabung.js";
import { platformDari } from "./gabung/platform.js";

const props = defineProps<{ kodeAwal: string | null; pesanAwal: string }>();
const emit = defineEmits<{
  berhasil: [hasil: Extract<HasilGabung, { ok: true }>, alamatSaatKirim: string | null];
}>();

const judul = ref<string | null>(null);
const kode = ref(props.kodeAwal ?? "");
const nama = ref("");
const pesan = ref(props.pesanAwal);
const salah = ref<Bidang[]>([]);
const mengirim = ref(false);
const sisaDtk = ref(0);
const terkunci = computed(() => mengirim.value || sisaDtk.value > 0);
let pewaktu: ReturnType<typeof setInterval> | undefined;

// Saat alamat berganti, formulir tidak dibuat ulang, supaya permintaan yang sedang berjalan
// tetap ditangani dan tombol tetap terkunci. Galat milik kode lama dibuang, kecuali pesan
// hitung mundur.
watch(
  () => props.kodeAwal,
  async (baru) => {
    kode.value = baru ?? "";
    salah.value = [];
    if (sisaDtk.value === 0) pesan.value = "";
    judul.value = await ambilJudulSesi();
  },
);

onMounted(async () => {
  judul.value = await ambilJudulSesi();
});
onUnmounted(() => clearInterval(pewaktu));

// Dihitung dari waktu selesai, karena pewaktu diperlambat saat layar HP tidak aktif.
function hitungMundur(detik: number): void {
  const selesai = Date.now() + detik * 1000;
  sisaDtk.value = detik;
  clearInterval(pewaktu);
  pewaktu = setInterval(() => {
    sisaDtk.value = Math.max(0, Math.ceil((selesai - Date.now()) / 1000));
    if (sisaDtk.value === 0) {
      clearInterval(pewaktu);
      pesan.value = "";
    }
  }, 250);
}

async function gabung(): Promise<void> {
  // Enter di keyboard bisa mengirim formulir walau tombol sudah dikunci.
  if (terkunci.value) return;
  mengirim.value = true;
  pesan.value = "";
  salah.value = [];
  const alamatSaatKirim = props.kodeAwal;
  const hasil = await kirimGabung({
    code: kode.value,
    nickname: nama.value,
    platform: platformDari(navigator.userAgent, navigator.maxTouchPoints),
  });
  mengirim.value = false;
  if (hasil.ok) return emit("berhasil", hasil, alamatSaatKirim);
  // Galat untuk kode yang sudah diganti tidak ditampilkan; batas laju tetap berlaku.
  if (props.kodeAwal !== alamatSaatKirim && !hasil.tungguDtk) return;
  pesan.value = hasil.pesan;
  salah.value = hasil.bidang;
  if (hasil.tungguDtk) hitungMundur(hasil.tungguDtk);
}
</script>

<template>
  <h1>Kelas IoT</h1>
  <p v-if="judul">{{ judul }}</p>
  <form @submit.prevent="gabung">
    <label for="kode">Kode sesi ({{ PANJANG_KODE }} karakter)</label>
    <input
      id="kode"
      v-model="kode"
      autocapitalize="characters"
      autocomplete="off"
      spellcheck="false"
      :aria-invalid="salah.includes('code')"
    />
    <label for="nama">Nama panggilan</label>
    <input id="nama" v-model="nama" autocomplete="off" :aria-invalid="salah.includes('nickname')" />
    <small>Jangan pakai nama asli atau NIM.</small>
    <p v-if="pesan" class="galat" role="alert">{{ pesan }}</p>
    <button type="submit" :disabled="terkunci">
      {{ mengirim ? "Menghubungi server…" : sisaDtk > 0 ? `Tunggu ${sisaDtk} detik` : "Gabung" }}
    </button>
  </form>
</template>
