import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    include: ['server/test/**/*.test.ts', 'packages/shared/test/**/*.test.ts', 'admin/test/**/*.test.ts'],
    fileParallelism: false,
    testTimeout: 30000,
    hookTimeout: 120000,
    env: { NODE_ENV: 'test' },
  },
});
