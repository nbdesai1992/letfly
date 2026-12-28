import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'tests/app',
  outputDir: 'test-results/app',
  fullyParallel: true,
  workers: 6,
  timeout: 40_000,
  expect: { timeout: 8_000 },
  reporter: [['list']],
  forbidOnly: true
})
