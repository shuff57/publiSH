import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'node',
    globals: true,
    setupFiles: ['./__tests__/setup.ts'],
    // Playwright specs (npm run e2e) live in e2e/ and run against staging, not here.
    exclude: ['**/node_modules/**', 'e2e/**'],
  },
  resolve: {
    alias: [
      { find: '@', replacement: path.resolve(__dirname, '.') },
      // custom-worker.js imports the build output, which does not exist until `npm run build:cf`.
      { find: /^\.\/\.open-next\/worker\.js$/, replacement: path.resolve(__dirname, '__tests__/helpers/open-next-worker-stub.js') },
    ],
  },
});
