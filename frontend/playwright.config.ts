import { defineConfig } from '@playwright/test';

const API_URL = 'http://127.0.0.1:8000';
const WEB_URL = 'http://localhost:5173';
// Set PYTHON to your virtualenv's interpreter if the backend packages are not global.
const python = process.env.PYTHON ?? 'python';

export default defineConfig({
  testDir: './e2e',
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  use: {
    baseURL: WEB_URL,
    viewport: { width: 1600, height: 900 },
    trace: 'retain-on-failure',
    launchOptions: { slowMo: Number(process.env.SLOWMO ?? 0) },
  },
  reporter: [
    ['list'],
    [
      'monocart-reporter',
      {
        name: 'Loom UI tests',
        outputFile: './monocart-report/index.html',
        coverage: {
          reports: [
            // html-spa leaves statements out unless they are listed.
            ['html-spa', { metricsToShow: ['statements', 'branches', 'functions', 'lines'] }],
            'console-summary',
          ],
        },
      },
    ],
  ],
  // Locally, servers that are already running are reused. Otherwise, and always in CI,
  // they are started here and stopped after the run.
  webServer: [
    {
      command: `"${python}" -m uvicorn app.main:app --port 8000`,
      cwd: '../backend',
      url: `${API_URL}/api/health`,
      reuseExistingServer: !process.env.CI,
      env: {
        LOOM_SKIP_DOTENV: '1',
        LOOM_MOCK_TOKEN_DELAY_MS: '0',
        LOOM_DB_PATH: 'data/e2e.db',
      },
    },
    {
      command: 'npm run dev',
      url: WEB_URL,
      reuseExistingServer: !process.env.CI,
      // Tells vite.config.ts to instrument the source for coverage.
      env: { COVERAGE: 'true' },
    },
  ],
});
