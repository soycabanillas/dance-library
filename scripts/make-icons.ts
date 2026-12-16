// Renders the home-screen icons (OFF-1) from src/client/public/icon.svg with the installed Chrome:
//   node scripts/make-icons.ts
// Writes icons/icon-192.png, icon-512.png, icon-maskable-512.png and apple-touch-icon.png (180 px). Run it again after
// changing icon.svg, and commit the PNGs.
import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from '@playwright/test';

const PUBLIC = resolve(import.meta.dirname, '..', 'src', 'client', 'public');
const source = readFileSync(join(PUBLIC, 'icon.svg'), 'utf8');
const background = /<rect[^>]*fill="([^"]+)"/.exec(source)?.[1] ?? '#1f1b2e';
// Everything but the rounded background: the dancer.
const figure = source
  .replace(/^<svg[^>]*>/, '')
  .replace(/<\/svg>\s*$/, '')
  .replace(/<rect[^>]*\/>/, '');

/** `inset`: how much of the square the dancer may use (maskable icons keep to the middle 80 %). */
function svg(size: number, opts: { rounded: boolean; inset: number }): string {
  const pad = (64 * (1 - opts.inset)) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 64 64">
    <rect width="64" height="64" ${opts.rounded ? 'rx="14"' : ''} fill="${background}"/>
    <g transform="translate(${pad} ${pad}) scale(${opts.inset})">${figure}</g></svg>`;
}

const icons = [
  { file: 'icon-192.png', size: 192, rounded: true, inset: 1 },
  { file: 'icon-512.png', size: 512, rounded: true, inset: 1 },
  { file: 'icon-maskable-512.png', size: 512, rounded: false, inset: 0.72 },
  // iPhone rounds the corners itself and shows transparency as black.
  { file: 'apple-touch-icon.png', size: 180, rounded: false, inset: 0.86 },
];

mkdirSync(join(PUBLIC, 'icons'), { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  for (const icon of icons) {
    await page.setViewportSize({ width: icon.size, height: icon.size });
    await page.setContent(
      `<html><body style="margin:0;background:transparent">${svg(icon.size, icon)}</body></html>`,
    );
    await page.screenshot({
      path: join(PUBLIC, 'icons', icon.file),
      omitBackground: true,
      clip: { x: 0, y: 0, width: icon.size, height: icon.size },
    });
    console.log(`icons/${icon.file}`);
  }
} finally {
  await browser.close();
}
