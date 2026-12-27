import { defineConfig } from 'vite'
import { verifyPack } from './scripts/region.mjs'
import { writeWorker } from './scripts/pwa-build.mjs'
export default defineConfig({
  plugins: [
    { name: 'verify-regional-pack', apply: 'build', buildStart: verifyPack },
    { name: 'offline-game', apply: 'build', writeBundle: ({ dir }) => writeWorker(dir) },
  ],
  optimizeDeps: {
    include: [
      'three',
      'three/addons/loaders/GLTFLoader.js',
      'three/addons/controls/OrbitControls.js',
      'three/addons/environments/RoomEnvironment.js',
      'leaflet',
      'idb',
      'lucide',
    ],
    exclude: ['@relate/relate-wasm', '@johnymontana/spatially-relate'],
  },
  build: { target: 'es2022' },
})
