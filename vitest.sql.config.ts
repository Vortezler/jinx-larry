import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { include: ['tests/sql/**/*.test.ts'], testTimeout: 120000, hookTimeout: 240000, fileParallelism: false },
});
