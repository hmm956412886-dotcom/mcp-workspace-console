// Based on meta/astryx apps/example-vite/vite.config.ts
import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import {astryxStylex} from '@astryxdesign/build/vite';

export default defineConfig({
  plugins: [...astryxStylex(), react()],
  server: {
    proxy: {
      '/api': 'http://127.0.0.1:8760',
    },
  },
});
