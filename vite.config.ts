import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { readFileSync } from "node:fs";

// https://vitejs.dev/config/
export default defineConfig({
  server: {
    host: "::",
    port: 8080,
    hmr: {
      overlay: false,
    },
  },
  plugins: [react(), {
    name: "qmaps-legacy-pwa-manifest",
    apply: "build",
    generateBundle() {
      // The current document links to the JSON MIME path. Existing clients can
      // still retrieve the old URL from the same source bytes.
      this.emitFile({
        type: "asset",
        fileName: "manifest.webmanifest",
        source: readFileSync(path.resolve(__dirname, "public/manifest.json")),
      });
    },
  }],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: (id) => {
          if (!id.includes("node_modules")) return undefined;
          if (id.includes("/react-router") || id.includes("@remix-run/router")) return "vendor-router";
          if (id.includes("@tanstack/react-query")) return "vendor-query";
          if (id.includes("@supabase")) return "vendor-supabase";
          if (id.includes("@radix-ui")) return "vendor-radix";
          // Note: do NOT manually chunk recharts/d3 — splitting them causes a
          // TDZ "Cannot access '_' before initialization" error in production
          // due to circular deps between recharts internals.
          return undefined;
        },
      },
    },
  },
});
