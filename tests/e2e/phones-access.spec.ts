import { expect, test } from '@playwright/test';

const PHONE = 'dance-mac.tailnet-example.ts.net';

test('PHN-1.3, PHN-1.4, PHN-1.5, PHN-1.7, PHN-1.10: on the Mac, find the Tailscale address and turn phone access on and off', async ({
  page,
  request,
}) => {
  // A request as `tailscale serve` forwards it from a phone (the e2e server's fake Tailscale is "installed").
  const fromPhone = (login: string | null) =>
    request.get('/api/health', {
      headers: {
        host: PHONE,
        'x-forwarded-for': '100.101.102.103',
        ...(login ? { 'tailscale-user-login': login } : {}),
      },
    });
  expect((await fromPhone('dancer@example.test')).status()).toBe(403);

  await page.goto('/#/settings');
  const panel = page.getByTestId('phones-panel');
  await expect(panel.getByTestId('phones-off')).toBeVisible();
  await panel.getByTestId('detect').click();
  await expect(panel.getByTestId('serving')).toBeVisible();
  await expect(panel.getByTestId('phone-host')).toHaveValue(PHONE);
  await expect(panel.getByTestId('phone-login')).toHaveValue('dancer@example.test');
  await panel.getByTestId('phones-on').click();
  await expect(panel.getByTestId('phone-url')).toHaveText(`https://${PHONE}`);
  await expect(panel).toHaveAttribute('data-enabled', 'true');

  expect((await fromPhone('dancer@example.test')).status()).toBe(200);
  expect((await fromPhone(null)).status()).toBe(403);
  expect((await fromPhone('friend@example.test')).status()).toBe(403);

  // The setting survives a reload, and turning it off closes the phone address again.
  await page.reload();
  await expect(panel.getByTestId('phone-url')).toBeVisible();
  await panel.getByTestId('phones-turn-off').click();
  await expect(panel.getByTestId('phones-off')).toBeVisible();
  expect((await fromPhone('dancer@example.test')).status()).toBe(403);
});
