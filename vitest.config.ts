import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'unit', include: ['src/**/*.test.ts'], environment: 'node' } },
      { test: { name: 'host', include: ['tests/host/**/*.test.ts'], environment: 'node', testTimeout: 30_000, hookTimeout: 30_000 } },
      // Real Claude Code. Run by hand only: npm run test:live
      { test: { name: 'live', include: process.env.LETFLY_LIVE ? ['tests/live/**/*.live.test.ts', 'tests/proof/**/*.live.test.ts'] : [], environment: 'node', hookTimeout: 60_000 } }
    ],
    passWithNoTests: true,
    coverage: { provider: 'v8', include: ['src/core/**/*.ts'], exclude: ['**/*.test.ts'], thresholds: { lines: 90 } }
  }
})
