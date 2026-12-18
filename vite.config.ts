import { defineConfig } from "vite";

// The page lives in app/; Tauri serves its build from dist/.
export default defineConfig({
  root: "app",
  clearScreen: false,
  build: { outDir: "../dist", emptyOutDir: true, target: "es2022" },
});
