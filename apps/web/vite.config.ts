import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [vue()],
  build: {
    // Berkas kecil tidak dijadikan data: URI, karena CSP img-src hanya mengizinkan 'self'.
    assetsInlineLimit: 0,
    rollupOptions: {
      // Halaman HP beralamat /hp; /proyektor dan /dosen menyusul (Fase 6).
      input: { hp: "hp.html" },
    },
  },
});
