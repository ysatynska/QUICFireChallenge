import { defineConfig } from 'vite';
import path from 'path';

export default defineConfig({
  //make every import of 'three' resolve to ONE copy
  resolve: {
    dedupe: ['three'],
    alias: {
      three: path.resolve(__dirname, 'node_modules/three'),
      'three/examples/': path.resolve(__dirname, 'node_modules/three/examples/'),
    },
  },

  //ensure Vite pre-bundles that single copy
  optimizeDeps: {
    include: ['three']
  },

  //dev-server settings
  server: {
    open: true,
    port: 5173
  }
});
