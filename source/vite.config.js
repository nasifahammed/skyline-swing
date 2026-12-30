import { defineConfig } from 'vite';

// Built into dist/, then tools/publish.mjs moves the result one level up, where GitHub Pages serves it.
export default defineConfig({
  base: './',
  build: { outDir: 'dist', target: 'es2022', chunkSizeWarningLimit: 4000, rollupOptions: { output: { manualChunks: (id) => (id.includes('rapier') ? 'physics' : id.includes('node_modules/three') ? 'three' : undefined) } } },
  server: { port: 5173 },
});
