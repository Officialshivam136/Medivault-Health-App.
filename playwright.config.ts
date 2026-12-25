import { defineConfig } from "@playwright/test";
const baseURL = process.env.MV_TEST_PORT
  ? "http://127.0.0.1:" + Number(process.env.MV_TEST_PORT)
  : "http://localhost:3000";
export default defineConfig({
  testDir: "./tests",
  use: {
    baseURL,
    channel: process.env.PLAYWRIGHT_CHANNEL || "chromium",
  },
  webServer: process.env.MV_TEST_PORT ? undefined : {
    command: "npm run dev",
    url: baseURL,
    reuseExistingServer: true,
  },
});
