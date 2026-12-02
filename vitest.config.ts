import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/*/src/**/*.test.ts", "apps/*/src/**/*.test.ts"],
    // Saat semua file tes berjalan paralel, tes pertama di sebuah file (memuat SQLite/Fastify)
    // kadang melewati batas bawaan 5 dtk. Dinaikkan ke 30 dtk (disetujui lead 02-12-2026).
    testTimeout: 30_000,
    hookTimeout: 30_000,
    // `npm run test:cakupan` → laporan baris/cabang yang belum teruji (folder coverage/, tidak masuk Git)
    coverage: {
      provider: "v8",
      include: ["packages/*/src/**/*.ts", "apps/*/src/**/*.ts"],
      exclude: ["**/*.test.ts"],
      reporter: ["text", "html"],
    },
  },
});
