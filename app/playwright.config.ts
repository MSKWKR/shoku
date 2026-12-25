import { defineConfig, devices } from '@playwright/test'
import { TIME_ZONE } from './e2e/env'

export default defineConfig({
  testDir: './e2e',
  // Not the whole of test-results/, which also holds the build being served.
  outputDir: 'test-results/artifacts',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: 'list',
  use: {
    ...devices['Pixel 7'],
    viewport: { width: 390, height: 844 },
    locale: 'zh-TW',
    timezoneId: TIME_ZONE,
    trace: 'retain-on-failure',
  },
  // The server is started per test and serves the app (see e2e/fixtures.ts).
})
