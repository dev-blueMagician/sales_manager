import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/src/**/*.test.ts', 'tools/*/src/**/*.test.ts'],
    environment: 'node',
    // better-sqlite3 is a native module; separate processes keep each test file's database apart.
    pool: 'forks',
  },
});
