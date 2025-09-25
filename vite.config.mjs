import { defineConfig } from 'vite';
import path from 'path';
import { fileURLToPath, URL } from 'url';
import mkcert from '  '

export default defineConfig({
  // to fix loaders for aframe-extras
  resolve: {
    alias: [ 
      {
        find: 'three/addons/loaders/FBXLoader.js',
        replacement: fileURLToPath(new URL('./node_modules/three/examples/jsm/loaders/FBXLoader.js', import.meta.url))
      },
      {
        find: 'three/addons/loaders/ColladaLoader.js',
        replacement: fileURLToPath(new URL('./node_modules/three/examples/jsm/loaders/ColladaLoader.js', import.meta.url))
      }
    ]
  },
  //ensure Vite pre-bundles that single copy
  optimizeDeps: {
    include: ['three']
  },

  plugins: [ mkcert() ],

  //dev-server settings
  server: {
    open: true,
    port: 5173
  }
});
