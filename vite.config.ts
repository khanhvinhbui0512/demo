import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  base: "/portfolio-allocation-pages/",
  plugins: [react()],
  worker: { format: "es" },
});
