import { defineConfig } from '@playwright/test'

const limits = process.env.LETFLY_LIMITS
export default defineConfig({
  // Real Claude Code, on the person's own plan. By hand only: npm run test:live-app
  testDir: process.env.LETFLY_FILM ? 'tests/film' : limits ? 'tests/limits' : process.env.LETFLY_LIVE ? 'tests/live-app' : 'tests/app',
  outputDir: limits ? 'test-results/limits' : 'test-results/app',
  globalSetup: './tests/app/setup.ts',
  fullyParallel: true,
  workers: limits ? 4 : 6,
  // Typing speed is measured with nothing else going on. The rest can share the Mac.
  ...(limits ? { projects: [{ name: 'alone', grep: /typing stays/ }, { name: 'together', grepInvert: /typing stays/, dependencies: ['alone'] }] } : {}),
  timeout: limits ? 90_000 : 40_000,
  expect: { timeout: 8_000 },
  reporter: [['list']],
  forbidOnly: true
})
