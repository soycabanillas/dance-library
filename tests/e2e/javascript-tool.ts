// A stand-in for Claude in Chrome's javascript_tool, for testing the Instagram sync skill's collector (COL-12).
// It behaves like the real tool did on the first real sync (2026-12-16):
// - the code is evaluated as a REPL line in the page, and the tool does NOT wait for a returned Promise: the
//   Promise is serialised by value, which prints `{}`;
// - a string result prints as it is; anything else prints as JSON;
// - the output is cut at OUTPUT_LIMIT characters and marked [TRUNCATED].
// Playwright's page.evaluate() awaits Promises and returns everything, which is why the first collector passed its
// tests and failed for real. Specs that test the skill's snippets go through this instead.
import type { Page } from '@playwright/test';

export const OUTPUT_LIMIT = 1000;
export const TRUNCATED = '[TRUNCATED]';

export type JavascriptTool = (code: string) => Promise<string>;

export async function javascriptTool(page: Page): Promise<JavascriptTool> {
  const cdp = await page.context().newCDPSession(page);
  return async (code) => {
    const r = await cdp.send('Runtime.evaluate', {
      expression: code,
      replMode: true,
      awaitPromise: false,
      returnByValue: true,
    });
    let out: string;
    if (r.exceptionDetails) {
      out = r.exceptionDetails.exception?.description ?? `Error: ${r.exceptionDetails.text}`;
    } else if (r.result.type === 'string') {
      out = r.result.value as string;
    } else if (r.result.type === 'undefined') {
      out = 'undefined';
    } else {
      out = JSON.stringify(r.result.value) ?? String(r.result.value);
    }
    return out.length > OUTPUT_LIMIT ? `${out.slice(0, OUTPUT_LIMIT)}… ${TRUNCATED}` : out;
  };
}
