import { defineConfig } from 'vitest/config';

const devPort = Number(process.env.VITE_DEV_PORT ?? 5173);
const previewPort = Number(process.env.VITE_PREVIEW_PORT ?? 4173);

export default defineConfig({
  base: './',
  server: {
    port: devPort,
    strictPort: true,
  },
  preview: {
    port: previewPort,
    strictPort: true,
  },
  build: {
    target: 'es2022',
    outDir: 'dist',
    sourcemap: false,
    chunkSizeWarningLimit: 6000,
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    testTimeout: 30000,
  },
});
