// A finger for the touch tests. In Chrome it's a real touch sent through the DevTools protocol; Playwright's WebKit can
// only tap, so there a press is sent as touch pointer events.
import type { CDPSession, Locator, Page } from '@playwright/test';

/** One finger on the screen. */
export class Finger {
  private readonly page: Page;
  private readonly cdp: CDPSession | null;
  constructor(page: Page, cdp: CDPSession | null) {
    this.page = page;
    this.cdp = cdp;
  }

  static async on(page: Page, browserName: string): Promise<Finger> {
    return new Finger(
      page,
      browserName === 'chromium' ? await page.context().newCDPSession(page) : null,
    );
  }

  async down(x: number, y: number): Promise<void> {
    if (this.cdp) {
      await this.cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x, y }],
      });
      return;
    }
    await this.pointer('pointerdown', x, y);
  }

  async move(x: number, y: number): Promise<void> {
    if (this.cdp) {
      await this.cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x, y }],
      });
      return;
    }
    await this.pointer('pointermove', x, y);
  }

  /**
   * Lifts the finger. With `thenClick` WebKit also gets the click a browser might send after a press that didn't
   * move (the worst case after a hold). Chrome decides for itself.
   */
  async up(x: number, y: number, thenClick = false): Promise<void> {
    if (this.cdp) {
      await this.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      return;
    }
    await this.pointer('pointerup', x, y);
    if (thenClick) await this.pointer('click', x, y);
  }

  private async pointer(type: string, x: number, y: number): Promise<void> {
    await this.page.evaluate(
      ({ type, x, y }) => {
        const w = window as unknown as { __fingerTarget?: Element | null };
        if (type === 'pointerdown') w.__fingerTarget = document.elementFromPoint(x, y);
        const el = w.__fingerTarget ?? document.elementFromPoint(x, y);
        const init = {
          bubbles: true,
          cancelable: true,
          composed: true,
          clientX: x,
          clientY: y,
          pointerId: 41,
          pointerType: 'touch',
          isPrimary: true,
          buttons: type === 'pointerup' || type === 'click' ? 0 : 1,
        };
        el?.dispatchEvent(
          type === 'click' ? new MouseEvent('click', init) : new PointerEvent(type, init),
        );
      },
      { type, x, y },
    );
  }
}

export async function center(l: Locator): Promise<{ x: number; y: number }> {
  const b = (await l.boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}
