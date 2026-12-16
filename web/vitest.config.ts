import { defineConfig } from 'vitest/config';

// happy-dom gives the tests a browser-like document + localStorage, which
// src/core.tsx reads at import time (API base endpoint persistence).
export default defineConfig({
  test: {
    environment: 'happy-dom',
    include: ['tests/**/*.test.ts'],
  },
});
