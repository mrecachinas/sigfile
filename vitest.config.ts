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
    globalSetup: './tests/http-server-setup.ts',
    // Same origin as the test server, so relative URLs resolve against it
    environmentOptions: { jsdom: { url: 'http://127.0.0.1:3000/' } },
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      reportsDirectory: './coverage',
    },
  },
});
