import { defineConfig, devices } from "@playwright/test";

const E2E_PORT = process.env.E2E_PORT || "3100";
const E2E_URL = `http://127.0.0.1:${E2E_PORT}`;

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: 1,
  reporter: "list",
  use: {
    baseURL: E2E_URL,
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    command: `npx next dev --hostname 127.0.0.1 --port ${E2E_PORT}`,
    url: `${E2E_URL}/health`,
    reuseExistingServer: false,
    timeout: 120000,
    env: {
      ...process.env,
      APP_URL: E2E_URL,
      ENABLE_DEV_MAILBOX: "true",
    },
  },
});
