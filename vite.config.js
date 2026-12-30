import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    target: 'es2020',
    rollupOptions: {
      input: {
        main: path.resolve(__dirname, 'index.html'),
        simple: path.resolve(__dirname, 'simple.html'),
        logo: path.resolve(__dirname, 'logo.html'),
        logoSimple: path.resolve(__dirname, 'logo-simple.html'),
        weiDance: path.resolve(__dirname, 'wei-dance.html'),
      },
      output: {
        manualChunks: {
          three: ['three'],
        },
      },
    },
  },
  server: {
    host: true,
    port: 5173,
  },
});
