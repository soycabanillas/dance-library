// The spec gate's mockup page (scripts/mockup.ts, docs/mockups.md), made from the example drawing and opened as a file:
// its two frames load, use the app's styles at their own widths and change screen together. Tooling, no requirement ID.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';

const out = mkdtempSync(join(tmpdir(), 'dl-mockup-'));
test.afterAll(() => rmSync(out, { recursive: true, force: true }));

test('mockup: clicking in one frame, or a button above them, changes the screen in both', async ({
  page,
}) => {
  const args = ['--ids', 'COL-5', '--screens', 'tests/fixtures/mockup/screens.html', '--out', out];
  const made = spawnSync(process.execPath, ['scripts/mockup.ts', ...args], { encoding: 'utf8' });
  expect(made.stderr).toBe('');
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(pathToFileURL(join(out, 'index.html')).href);

  const phone = page.frameLocator('iframe[title="Phone"]');
  const mac = page.frameLocator('iframe[title="Mac"]');
  const pressed = page.locator('.screens [aria-pressed="true"]');
  await expect(pressed).toHaveText('The collection');
  for (const frame of [phone, mac]) {
    await expect(frame.getByRole('heading', { name: 'Lindy basics' })).toBeVisible();
    await expect(frame.getByRole('dialog')).toBeHidden();
  }
  // Touch-sized buttons in the phone frame only, whatever this browser's pointer is.
  const height = (f: typeof phone) =>
    f
      .getByRole('button', { name: 'Add as link' })
      .first()
      .evaluate((b) => b.getBoundingClientRect().height);
  expect(await height(phone)).toBeGreaterThanOrEqual(44);
  expect(await height(mac)).toBeLessThan(44);

  // The preview is drawn inside its page: both show.
  await phone.getByRole('button', { name: 'Preview: Swingout variations' }).click();
  await expect(pressed).toHaveText('The preview');
  for (const frame of [phone, mac]) {
    await expect(frame.getByRole('dialog')).toBeVisible();
    await expect(frame.getByRole('heading', { name: 'Lindy basics' })).toBeVisible();
  }
  await mac.getByRole('dialog').getByRole('button', { name: 'Download' }).click();
  await expect(pressed).toHaveText('After Download');
  await expect(phone.getByText('In queue')).toBeVisible();
  await expect(phone.getByRole('dialog')).toBeHidden();

  await page.getByRole('button', { name: 'The collection' }).click();
  await expect(phone.getByText('Not in library')).toBeVisible();
  // A link in the drawing goes nowhere.
  await phone.getByRole('link', { name: 'Practice' }).click();
  await expect(phone.getByText('Not in library')).toBeVisible();
  expect(errors).toEqual([]);
});
