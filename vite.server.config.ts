import { defineConfig } from "vite";

export default defineConfig({
  publicDir: false,
  build: {
    ssr: "server/index-prod.ts",
    outDir: "dist",
    emptyOutDir: false,
    rollupOptions: {
      output: { entryFileNames: "index.js" },
    },
  },
});
