import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Driver } from './driver';

export const MOCKUPS = path.resolve(__dirname, '../../docs/reset/mockups');
export const LIST = path.join(MOCKUPS, '2026-12-ui-screens.json');
export const PROTOTYPE = path.join(MOCKUPS, '2026-12-ui-v2.html');

/** A message when the prototype was edited and the screen list was not. */
export function fingerprint(html = PROTOTYPE, list = LIST): string | undefined {
  const recorded = JSON.parse(readFileSync(list, 'utf8')).sha256;
  const hash = createHash('sha256').update(readFileSync(html)).digest('hex');
  if (hash === recorded) return undefined;
  return `The prototype changed (${path.basename(html)}). Update the shared tests, then set sha256 in ${path.basename(list)} to ${hash}`;
}

export function prototypeDriver({ html = PROTOTYPE, list = LIST } = {}): Driver {
  return {
    name: 'prototype',
    stale: () => fingerprint(html, list),
    async open(page, env) {
      const url = pathToFileURL(html);
      url.search = env.release === 1 ? '?bare&release=1' : '?bare';
      await page.goto(url.href);
      // Demo states live behind the side panel's buttons, which still work unseen.
      if (env.given) {
        const found = await page.evaluate((id) => {
          // `map:After a crash`: a screen that only the App map leads to.
          const button = id.startsWith('map:')
            ? [...document.querySelectorAll<HTMLElement>('#map [data-do^="go:"]')].find(
                (b) => b.textContent === id.slice(4)
              )
            : document.querySelector<HTMLElement>(`[data-show="${id}"]`);
          button?.click();
          return !!button;
        }, env.given);
        if (!found) throw new Error(`The prototype has no state called “${env.given}”`);
      }
      if (env.size === 'page') await page.keyboard.press('Alt+KeyE');
    },
  };
}
