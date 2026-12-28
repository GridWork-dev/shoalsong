import { defineConfig } from "vite";

// Relative asset URLs, so a build runs from any folder or static host.
// Without the preload polyfill, a build holds only this project's own code.
export default defineConfig({
  base: "./",
  build: { target: "baseline-widely-available", modulePreload: { polyfill: false } },
});
