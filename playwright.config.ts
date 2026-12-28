import { defineConfig } from '@playwright/test'

const limits = process.env.LETFLY_LIMITS
export default defineConfig({
  testDir: limits ? 'tests/limits' : 'tests/app',
  outputDir: limits ? 'test-results/limits' : 'test-results/app',
  globalSetup: './tests/app/setup.ts',
  fullyParallel: true,
  workers: limits ? 1 : 6,
  timeout: limits ? 90_000 : 40_000,
  expect: { timeout: 8_000 },
  reporter: [['list']],
  forbidOnly: true
})
