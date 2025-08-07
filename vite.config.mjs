// vite.config.js
import { defineConfig } from 'vite';
import path from 'path';

export default defineConfig({
  // ⬇️ make every import of 'three' resolve to ONE copy
  resolve: {
    alias: {
      three: path.resolve(__dirname, 'node_modules/three')
    },
    dedupe: ['three']
  },

  // ⬇️ ensure Vite pre-bundles that single copy
  optimizeDeps: {
    include: ['three']
  },

  // your existing dev-server settings
  server: {
    open: true,
    port: 5173
  }
});
