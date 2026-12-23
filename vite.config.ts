import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
  server: {
    allowedHosts: [".vercel.run"],
    host: "::",
    port: 8080,
  },
  plugins: [react(), mode === "development" && componentTagger()].filter(Boolean),
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
  build: {
    rollupOptions: {
      input: { index: "index.html", dated: "src/reading.ts" },
      output: {
        entryFileNames: chunk => chunk.name === "dated" ? "dated-entry.js" : "assets/[name]-[hash].js",
        // The app and dated document share a reader. Group the two
        // stable dependencies independently, then the reader's static
        // imports. Dialogs and optional routes stay behind their imports.
        codeSplitting: {
          groups: [
            { name: 'supabase', test: /\/node_modules\/@supabase\// },
            { name: 'framework', test: /\/node_modules\/(?:react|react-dom|scheduler|react-router(?:-dom)?|@tanstack|@remix-run)\// },
            { name: 'main', test: /\/src\/main\.tsx$/ },
          ],
        },
      },
    },
  },
}));
