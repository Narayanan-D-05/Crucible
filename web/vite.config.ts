import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Two pages: the scroll story (index.html) and the live round (live.html). /api goes to the local live server.
const live = { "/api": { target: "http://localhost:4022", changeOrigin: true } };

export default defineConfig({
  plugins: [react()],
  server: { proxy: live },
  preview: { proxy: live },
  build: { rollupOptions: { input: { main: "index.html", live: "live.html" } } },
});
