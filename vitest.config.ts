import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'unit', include: ['src/**/*.test.ts'], environment: 'node' } },
      { test: { name: 'host', include: ['tests/host/**/*.test.ts'], environment: 'node', testTimeout: 30_000, hookTimeout: 30_000 } }
    ],
    coverage: { provider: 'v8', include: ['src/core/**/*.ts'], exclude: ['**/*.test.ts'], thresholds: { lines: 90 } }
  }
})
