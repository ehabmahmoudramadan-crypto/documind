import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Served from https://ehabmahmoudramadan-crypto.github.io/documind/
export default defineConfig({
  base: '/documind/',
  plugins: [react()],
  build: { target: 'es2022', sourcemap: false },
});
