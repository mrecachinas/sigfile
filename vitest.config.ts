import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

const { version } = JSON.parse(readFileSync('./package.json', 'utf8'));

export default defineConfig({
  define: {
    __SIGFILE_VERSION__: JSON.stringify(version),
  },
  test: {
    include: [
      'tests/**/*.test.ts',
      'tests/**/*.nodetest.ts',
      'tests/**/*.browsertest.ts',
    ],
    environment: 'node',
    globals: true,
    globalSetup: './tests/browser-setup.ts',
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      reportsDirectory: './coverage',
    },
  },
});
