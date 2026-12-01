import { defineConfig } from 'vite';

// Relative base so the static build works from any sub-path (GitHub Pages, file hosting, artifacts).
export default defineConfig({
  base: './',
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
  worker: { format: 'es' },
  test: { include: ['tests/**/*.test.ts'], testTimeout: 60000 },
} as any);
