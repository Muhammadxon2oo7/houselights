import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  root: import.meta.dirname,
  base: './',
  plugins: [react()],
  build: { outDir: '../static/ui', emptyOutDir: true, target: 'es2022' },
  server: { port: 4180, strictPort: true },
});
