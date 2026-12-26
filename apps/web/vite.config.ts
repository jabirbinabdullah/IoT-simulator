import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [vue()],
  // Server pengembangan meneruskan API dan MQTT ke server kelas. JANGAN pakai --host: lewat proxy,
  // orang lain di jaringan akan terlihat sebagai localhost dan lolos batas login dosen.
  server: {
    proxy: {
      "/api": "http://localhost:3000",
      "/mqtt": { target: "ws://localhost:3000", ws: true },
    },
  },
  build: {
    // Berkas kecil tidak dijadikan data: URI, karena CSP img-src hanya mengizinkan 'self'.
    assetsInlineLimit: 0,
    rollupOptions: {
      // Halaman HP beralamat /hp; /proyektor dan /dosen menyusul (Fase 6).
      input: { hp: "hp.html" },
    },
  },
});
