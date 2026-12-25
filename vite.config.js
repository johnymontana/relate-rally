import { defineConfig } from 'vite'
export default defineConfig({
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
