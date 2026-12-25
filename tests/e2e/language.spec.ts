import { expect, test } from '@playwright/test';
import { addLinks, expectNoHorizontalScroll } from './helpers.ts';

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

  // Automatic follows the Mac, whose first language is English here.
  await page.getByTestId('language-select').selectOption('es');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Ajustes');
  await page.getByTestId('language-select').selectOption({ label: 'Automático (idioma del Mac)' });
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Settings');
  await page.reload();
  await expect(page.getByTestId('language-select')).toHaveValue('auto');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Settings');
});

test('LNG-1.6: on a Spanish page, titles, notes and category names stay as they were typed', async ({
  page,
  request,
}) => {
  // Words the app itself translates.
  const [id] = await addLinks(request, ['https://www.youtube.com/watch?v=typedtitle1'], 'link');
  await request.patch(`/api/videos/${id}`, { data: { title: 'Practice', notes: 'Queue' } });
  const made = await request.post('/api/groups', { data: { name: 'Library' } });
  const group = (await made.json()) as { id: number };
  await request.post('/api/values', { data: { groupId: group.id, name: 'Settings' } });
  await request.patch('/api/settings', { data: { language: 'es' } });
  try {
    await page.goto('/#/categories');
    await expect(page.getByRole('navigation', { name: 'Menú' })).toContainText('Biblioteca');
    const typed = page.locator('[data-testid="group"][data-group="Library"]');
    await expect(typed.getByRole('heading')).toHaveText('Library');
    await expect(typed.getByTestId('value-row')).toContainText('Settings');
    await page.goto('/#/');
    await expect(page.locator(`[data-id="${id}"] .title`)).toHaveText('Practice');
    await page.goto(`/#/video/${id}`);
    await expect(page.getByTestId('video-title')).toHaveText('Practice');
    await expect(page.locator('textarea[name="notes"]')).toHaveValue('Queue');
  } finally {
    await request.delete(`/api/groups/${group.id}`);
  }
});
