import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  base: './',
  build: {
    // pdf.js lokal, adapter, dan view Wave 2 ikut dibundel di chunk utama untuk aplikasi offline ini.
    chunkSizeWarningLimit: 1000,
  },
  resolve: process.env.VITEST
    ? {
        alias: [
          {
            find: /^pdfjs-dist$/,
            replacement: fileURLToPath(
              new URL('./node_modules/pdfjs-dist/legacy/build/pdf.mjs', import.meta.url),
            ),
          },
        ],
      }
    : undefined,
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'],
    testTimeout: 30000,
  },
});
