import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [vue()],
  build: {
    rollupOptions: {
      // Halaman HP beralamat /hp; /proyektor dan /dosen menyusul (Fase 6).
      input: { hp: "hp.html" },
    },
  },
});
