import {
  test,
  expect,
  contextNode,
  loadRagTemplate,
  SEEDED_EVAL_SUITE,
  STALE_CHUNK_ID,
} from './fixtures';

// Smoke tests for the core flows in issue #16. Each test gets a fresh page and
// does its own setup, so any one can run alone and in any order.

test.beforeEach(async ({ page }) => {
  await page.goto('/');
});

test.describe('templates', () => {
  test('loading the RAG template puts its five nodes on the canvas', async ({ page }) => {
    await loadRagTemplate(page);

    await expect(page.locator('.react-flow__node[data-id^="tpl_rag_"]')).toHaveCount(5);
  });
});

test.describe('context chunks', () => {
  test.beforeEach(async ({ page }) => {
    await loadRagTemplate(page);
  });

  test('muting a chunk marks it as muted', async ({ page }) => {
    const chunk = contextNode(page, STALE_CHUNK_ID);

    await chunk.getByTitle('Mute Context Node').click();

    await expect(chunk.getByTitle('Unmute Context Node')).toBeVisible();
  });

  test('compiling leaves a muted chunk out', async ({ page }) => {
    await contextNode(page, STALE_CHUNK_ID).getByTitle('Mute Context Node').click();

    const compileResponse = page.waitForResponse('**/api/compile');
    await page.getByRole('button', { name: 'Compile DAG' }).click();
    const { nodes_muted } = await (await compileResponse).json();

    expect(nodes_muted).toContainEqual(expect.objectContaining({ id: STALE_CHUNK_ID }));
  });
});

test.describe('theme', () => {
  test('the theme button switches the app to light mode', async ({ page }) => {
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    await page.getByRole('button', { name: 'Switch to White Mode' }).click();

    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  });
});

test.describe('evals', () => {
  test('the Evals button opens the drawer with the saved suites', async ({ page }) => {
    await page.getByRole('button', { name: /evals/i }).click();

    const drawer = page.getByRole('dialog', { name: 'Automated Eval & Regression Suite' });
    await expect(drawer.getByRole('combobox', { name: 'Select eval suite' })).toContainText(
      SEEDED_EVAL_SUITE,
    );
  });
});
