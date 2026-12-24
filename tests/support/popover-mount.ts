import type { Frame, Page } from '@playwright/test';
import { mountPopoverFrame } from '../../apps/tagged/src/background/popover';
import { expect, type Harness } from './extension-fixture';

/** The in-page palette over `page`, mounted as the worker does it, with a real grant. */
export async function mount(harness: Harness, page: Page, url: string): Promise<Frame> {
  const frame = await mountFrame(harness, page, url);
  await expect(frame.getByRole('combobox')).toHaveAttribute('aria-busy', 'false');
  return frame;
}

/** The same frame, without waiting for any particular interface inside it. */
export async function mountFrame(harness: Harness, page: Page, url: string): Promise<Frame> {
  const src = await harness.page.evaluate(async (pageUrl) => {
    const tab = (await chrome.tabs.query({})).find((t) => t.url === pageUrl);
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const token = btoa(String.fromCharCode(...bytes))
      .replaceAll('+', '-')
      .replaceAll('/', '_')
      .replaceAll('=', '');
    const digest = new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
    );
    const hash = [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
    await chrome.storage.session.set({
      [`tagged.popoverCap.v1.${tab?.id}`]: {
        hash,
        mode: 'palette',
        origin: new URL(pageUrl).origin,
      },
    });
    return `${chrome.runtime.getURL('/popover.html')}?capability=${token}&mode=palette`;
  }, url);
  await page.evaluate(mountPopoverFrame, src);
  await expect.poll(() => popover(page) !== undefined).toBe(true);
  return popover(page) as Frame;
}

export const popover = (page: Page) => page.frames().find((f) => f.url().includes('/popover.html'));
