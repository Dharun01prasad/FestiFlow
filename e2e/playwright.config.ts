import { defineConfig, devices } from '@playwright/test';

// Fresh local API (in-memory store) and web dev server on dedicated ports.
// Tests use the separate e2e event, never the demo event.
const API_PORT = 3100;
const WEB_PORT = 5174;

export default defineConfig({
  testDir: '.',
  timeout: 60_000,
  expect: { timeout: 12_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: { baseURL: `http://127.0.0.1:${WEB_PORT}`, trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
  ],
  webServer: [
    {
      command: 'node apps/api/src/main.ts',
      cwd: '..',
      url: `http://127.0.0.1:${API_PORT}/api/health`,
      env: { PORT: String(API_PORT), FESTIFLOW_MODE: process.env.FESTIFLOW_MODE ?? 'local-dev' },
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: `npx vite --port ${WEB_PORT} --strictPort --host 127.0.0.1`,
      cwd: '../apps/web',
      url: `http://127.0.0.1:${WEB_PORT}`,
      env: { FESTIFLOW_API_URL: `http://127.0.0.1:${API_PORT}` },
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
