import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { readFileSync } from "node:fs";

function appEntry(mode: string) {
  const urlKey = "VITE_SUPABASE_URL";
  const publicKey = "VITE_SUPABASE_PUBLISHABLE_KEY";
  const env = loadEnv(mode, __dirname, [urlKey, publicKey]);
  const hasUrl = Boolean(env[urlKey]?.trim());
  const hasKey = Boolean(env[publicKey]?.trim());
  if (hasUrl !== hasKey) throw new Error("Classic requires both VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY.");
  return path.resolve(__dirname, hasUrl ? "src/App.tsx" : "src/IndependentApp.tsx");
}

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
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
    alias: [
      // Select the entry at build time so the independent bundle cannot initialize Classic.
      { find: /^@\/App$/, replacement: appEntry(mode) },
      { find: "@", replacement: path.resolve(__dirname, "./src") },
    ],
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
}));
