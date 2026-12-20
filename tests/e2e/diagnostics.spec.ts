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

  await page.goto('/#/diagnostics');
  await expect(page.getByTestId('version-mac')).toContainText(`${pkg.version} (${mac.commit})`);
  await expect(page.getByTestId('version-mac')).toContainText('built');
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
  await expect(page.getByTestId('version-mac')).toContainText('9.9.9 (0000000)');

  // Reloading loads the Mac's app; here the Mac answers its real version again, so the notice goes.
  await page.unroute('**/api/version');
  await notice.getByRole('button', { name: 'Reload now' }).click();
  await expect(page.getByTestId('diagnostics-page')).toBeVisible();
  await expect(page.getByTestId('version-differs')).toHaveCount(0);
});
