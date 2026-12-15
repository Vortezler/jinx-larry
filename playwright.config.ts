import { defineConfig } from '@playwright/test';

// Browser tests for the standalone client against its dev mock. Set
// BROWSER_CHANNEL=msedge (or chrome) to use an installed browser when
// Playwright's own Chromium build is not installed.
export default defineConfig({
  testDir: './tests/browser',
  workers: 1,
  reporter: 'line',
  use: {
    baseURL: 'http://127.0.0.1:5181',
    viewport: { width: 1280, height: 720 },
    ...(process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {}),
  },
  webServer: { command: 'npm run dev', url: 'http://127.0.0.1:5181/jinx-larry/', reuseExistingServer: true },
});
