import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Standalone dev server for working on the tool's UI alone.
// In production the tool is compiled into the hub (see SKILL.md), not deployed by itself.
export default defineConfig({
  plugins: [react()],
  // Force a single React copy across workspace packages (avoids React error #525).
  resolve: {
    dedupe: ["react", "react-dom"],
  },
  server: {
    port: 5175, // change to a free port, see SKILL.md
    strictPort: true,
  },
});
