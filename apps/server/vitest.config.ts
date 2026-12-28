import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    globalSetup: './test/global-setup.ts',
    // They share one database and one Redis.
    fileParallelism: false,
    // The first test also loads the modules, which is slow on a busy machine.
    testTimeout: 20_000,
  },
});
