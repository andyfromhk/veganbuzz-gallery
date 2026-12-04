import { defineConfig } from "vite";
import preact from "@preact/preset-vite";
import { cloudflare } from "@cloudflare/vite-plugin";

export default defineConfig({
  plugins: [preact(), cloudflare()],
  environments: {
    // Two pages for the browser: the client gallery and the admin.
    // Set on the client environment only, so the Worker build keeps its own entry.
    client: {
      build: {
        rolldownOptions: {
          input: { gallery: "index.html", admin: "admin.html" },
        },
      },
    },
  },
});
