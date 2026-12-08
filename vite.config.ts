import { defineConfig } from 'vite';

// Relative base so the build works at any path, e.g. https://<user>.github.io/SnowflakeDrawing/
export default defineConfig({
  base: './',
  // three.js is lazy-loaded only for the 3D print view, so a large chunk there is expected.
  build: { chunkSizeWarningLimit: 800 },
});
