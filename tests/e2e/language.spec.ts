import { expect, test } from '@playwright/test';
import { expectNoHorizontalScroll } from './helpers.ts';

test.afterEach(async ({ request }) => {
  await request.patch('/api/settings', { data: { language: 'auto' } });
});

test('LNG-1.1, LNG-1.2, LNG-1.4, LNG-1.7: switch between English and Spanish from the header and Settings; the choice is kept', async ({
  page,
}) => {
  await page.goto('/#/');
  const nav = page.getByRole('navigation', { name: 'Menu' });
  await expect(nav).toContainText('Library');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');

  await page.getByTestId('lang-es').click();
  await expect(page.getByRole('navigation', { name: 'Menú' })).toContainText('Biblioteca');
  await expect(page.locator('html')).toHaveAttribute('lang', 'es');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'es');
  await page.goto('/#/settings');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Ajustes');
  await expect(page.getByTestId('language-select')).toHaveValue('es');

  // Spanish strings are longer: still no sideways scrolling on a phone-sized screen.
  await page.setViewportSize({ width: 375, height: 812 });
  for (const path of ['/#/', '/#/settings', '/#/categories', '/#/add'])
    await page.goto(path).then(() => expectNoHorizontalScroll(page));
  await page.setViewportSize({ width: 1280, height: 800 });

  await page.goto('/#/settings');
  await page.getByTestId('language-select').selectOption('en');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Settings');
  await page.getByTestId('lang-es').click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Ajustes');
  await page.getByTestId('lang-en').click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Settings');
  // User text is never translated.
  await page.goto('/#/categories');
  await expect(page.getByTestId('group').first()).toContainText('Solo or Couple');
});
