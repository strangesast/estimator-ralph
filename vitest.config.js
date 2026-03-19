import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'jsdom',
    include: ['tests/unit/**/*.test.js'],
    passWithNoTests: true,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.js'],
      // Target: 80% line coverage (enforced when test suites are complete)
      reporter: ['text', 'html'],
    },
    reporters: ['default'],
  },
});
