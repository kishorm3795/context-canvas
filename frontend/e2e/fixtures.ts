import { test as base, expect, type Page } from '@playwright/test';
import { addCoverageReport } from 'monocart-reporter';

export const STALE_CHUNK_ID = 'tpl_rag_stale';
// Seeded by the backend (backend/app/eval_engine.py).
export const SEEDED_EVAL_SUITE = 'RBI Compliance Regression';

export const test = base.extend<{ skipIntro: void; coverage: void }>({
  // Skip the intro overlay that covers the app on first visit.
  skipIntro: [
    async ({ page }, use) => {
      await page.addInitScript(() => sessionStorage.setItem('loom-demo-dismissed', '1'));
      await use();
    },
    { auto: true },
  ],
  // Hands the counters of the instrumented app to the report. A reused dev server
  // has none unless it was started with COVERAGE=true.
  coverage: [
    async ({ page }, use, testInfo) => {
      await use();
      const data = await page.evaluate(() => (window as { __coverage__?: object }).__coverage__);
      if (data) await addCoverageReport(data, testInfo);
      else console.warn('No coverage: the frontend was not started with COVERAGE=true');
    },
    { auto: true },
  ],
});

export { expect };

export const contextNode = (page: Page, id: string) =>
  page.locator(`.react-flow__node[data-id="${id}"]`);

export async function loadRagTemplate(page: Page) {
  await page.getByRole('button', { name: 'Open Starter Templates and JSON Importer' }).click();
  await page.getByRole('button', { name: /RAG Hallucination Debug/ }).click();
  await expect(contextNode(page, STALE_CHUNK_ID)).toBeVisible();
}
