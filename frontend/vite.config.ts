import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The backend runs separately on 8000; proxying /api keeps the browser on one
// origin, so the app behaves in development the way it would if the two were
// served together.
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/api": {
        target: "http://127.0.0.1:8000",
        changeOrigin: true,
      },
    },
  },
});
