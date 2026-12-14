import {defineConfig} from "vite";
import {resolve} from "node:path";

// base "./" makes every asset path relative, so the site works from any
// GitHub Pages sub-path (https://USER.github.io/REPO/) and on a custom domain.
export default defineConfig({
  base: "./",
  publicDir: "public",
  build: {
    outDir: "dist",
    target: "esnext",
    rollupOptions: {
      // Firebase SDK modules are loaded from Google's CDN at runtime.
      external: [/^https:\/\//],
      input: {
        main: resolve(__dirname, "index.html"),
        admin: resolve(__dirname, "admin.html"),
        login: resolve(__dirname, "login.html"),
        notFound: resolve(__dirname, "404.html"),
      },
    },
  },
});
