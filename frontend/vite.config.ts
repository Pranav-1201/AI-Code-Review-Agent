import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react-swc";
import path from "path";

import { seoPlugin } from "./vite-plugin-seo";

// The API is on the page's own origin, as it is behind Caddy in production.
const proxy = {
  "/api": {
    target: process.env.API_TARGET ?? "http://127.0.0.1:8000",
    rewrite: (address: string) => address.replace(/^\/api/, ""),
  },
};

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
  server: {
    host: "::",
    port: 8080,
    // Refuse to start rather than drift to 8081 when 8080 is busy. The drift is
    // silent and the page still loads, so the app looks up - but the backend
    // refuses every scan from an address it does not know (LOCAL_ORIGINS in
    // backend/app/api_guard.py). start.bat polls 8080 too, so it
    // never opens the browser either. A stale dev server from a previous run is
    // the usual cause, and a loud "port in use" points straight at it.
    strictPort: true,
    proxy,
    hmr: {
      overlay: false,
    },
  },
  preview: { proxy },
  plugins: [
    react(),
    // Emits dist/404.html always, and dist/sitemap.xml plus the robots.txt
    // pointer only when a real origin is configured. Reads the same route
    // table as the app and the Caddyfile.
    seoPlugin({ siteUrl: process.env.VITE_SITE_URL }),
  ],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
    dedupe: ["react", "react-dom", "react/jsx-runtime", "react/jsx-dev-runtime"],
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    // Narrow on purpose. The default glob would also collect e2e/*.spec.ts,
    // where Playwright's `test` and `expect` are different objects from
    // vitest's — the two harnesses must not see each other's files.
    include: ["src/**/*.test.{ts,tsx}"],
    coverage: {
      provider: "v8",
      reporter: ["text-summary", "html"],
      // Every source file, not only the ones a test happened to import. A page
      // with no tests has to show as 0%, or the total flatters the suite.
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/*.test.{ts,tsx}", "src/test/**", "src/components/ui/**", "src/**/*.d.ts"],
    },
  },
}));
