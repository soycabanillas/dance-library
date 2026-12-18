// The screenshot tests' setup (docs/testing.md › Screenshots): CI runs them in the Playwright image of the installed
// @playwright/test, so a Playwright update also updates the image (and its pictures, /dl-update-dependencies).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(import.meta.dirname, '../..');
const read = (f: string) => readFileSync(join(root, f), 'utf8');

describe('screenshot tests', () => {
  it("CI's Playwright image is the version of the installed @playwright/test", () => {
    const lock = JSON.parse(read('package-lock.json')) as {
      packages: Record<string, { version?: string }>;
    };
    const installed = lock.packages['node_modules/@playwright/test']?.version;
    const images = [
      ...read('.github/workflows/ci.yml').matchAll(/mcr\.microsoft\.com\/playwright:v([\d.]+)-/g),
    ].map((m) => m[1]);
    expect(installed).toMatch(/^\d+\.\d+\.\d+$/);
    expect(images.length).toBeGreaterThan(0);
    for (const v of images) expect(v).toBe(installed);
  });

  it('run in CI only, and not in verify, since their pictures are Linux Chromium', () => {
    const pkg = JSON.parse(read('package.json')) as { scripts: Record<string, string> };
    expect(pkg.scripts['test:visual']).toBeDefined();
    expect(pkg.scripts.verify).not.toMatch(/visual/);
    expect(pkg.scripts['check:fast']).not.toMatch(/visual/);
    expect(read('.github/workflows/ci.yml')).toMatch(/^\s+run: npm run test:visual$/m);
  });
});
