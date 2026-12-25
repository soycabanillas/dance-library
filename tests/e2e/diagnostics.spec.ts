import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import pkg from '../../package.json' with { type: 'json' };

test('MAC-3.1, MAC-3.2, MAC-3.7, MAC-3.9: Diagnostics shows the version on the Mac and on this device, with no notice when they match', async ({
  page,
  request,
}) => {
  const mac = (await (await request.get('/api/version')).json()) as {
    version: string;
    commit: string | null;
    builtAt: string | null;
  };
  // The E2E server serves the client built for this run.
  expect(mac.version).toBe(pkg.version);
  expect(mac.commit).toMatch(/^[0-9a-f]{7}$/);
  expect(Date.parse(mac.builtAt ?? '')).not.toBeNaN();
  const built = join(import.meta.dirname, '../../dist/client/build-info.json');
  expect(JSON.parse(readFileSync(built, 'utf8'))).toEqual({ ...mac, version: pkg.version });

  await page.goto('/#/diagnostics');
  await expect(page.getByTestId('version-mac')).toContainText(`${pkg.version} (${mac.commit})`);
  const when = await page.evaluate((iso) => new Date(iso).toLocaleString('en'), mac.builtAt!);
  await expect(page.getByTestId('version-mac')).toContainText(`built ${when}`);
  // At the top of the tools table: the Mac, then this device.
  const rows = page.getByRole('table').first().getByRole('row');
  await expect(rows.nth(0)).toContainText('Dance Library on the Mac');
  await expect(rows.nth(1)).toContainText('Dance Library on this device');
  await expect(page.getByTestId('version-device')).toContainText(`${pkg.version} (${mac.commit})`);
  await expect(page.getByTestId('version-differs')).toHaveCount(0);
});

test('MAC-3.8: a device that runs another version than the Mac sees both and can reload', async ({
  page,
}) => {
  // The Mac now runs a newer release than the app this page loaded.
  await page.route('**/api/version', (route) =>
    route.fulfill({
      json: { version: '9.9.9', commit: '0000000', builtAt: '2027-01-01T10:00:00.000Z' },
    }),
  );
  await page.goto('/#/diagnostics');
  const notice = page.getByTestId('version-differs');
  await expect(notice).toContainText('9.9.9 (0000000)');
  await expect(notice).toContainText(pkg.version);
  await expect(notice).toContainText(
    'The app updates the next time you open it while connected to the Mac.',
  );
  await expect(page.getByTestId('version-mac')).toContainText('9.9.9 (0000000)');

  // Reloading loads the Mac's app; here the Mac answers its real version again, so the notice goes.
  await page.unroute('**/api/version');
  await notice.getByRole('button', { name: 'Reload now' }).click();
  await expect(page.getByTestId('diagnostics-page')).toBeVisible();
  await expect(page.getByTestId('version-differs')).toHaveCount(0);
});

test('MAC-3.10: Diagnostics says all of this in Spanish too', async ({ page, request }) => {
  await page.route('**/api/version', (route) =>
    route.fulfill({
      json: { version: '9.9.9', commit: '0000000', builtAt: '2027-01-01T10:00:00.000Z' },
    }),
  );
  await request.patch('/api/settings', { data: { language: 'es' } });
  try {
    await page.goto('/#/diagnostics');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Diagnóstico');
    const when = await page.evaluate(() =>
      new Date('2027-01-01T10:00:00.000Z').toLocaleString('es'),
    );
    await expect(page.getByTestId('version-mac')).toContainText('Dance Library en el Mac');
    await expect(page.getByTestId('version-mac')).toContainText(`compilada el ${when}`);
    await expect(page.getByTestId('version-device')).toContainText(
      'Dance Library en este dispositivo',
    );
    const notice = page.getByTestId('version-differs');
    await expect(notice).toContainText('el Mac usa 9.9.9 (0000000)');
    await expect(notice).toContainText(
      'La app se actualiza la próxima vez que la abras con conexión al Mac.',
    );
    await expect(notice.getByRole('button')).toHaveText('Recargar ahora');
  } finally {
    await request.patch('/api/settings', { data: { language: 'auto' } });
  }
});
