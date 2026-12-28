import type { Page } from '@playwright/test';
import type { Size, Step, Theme } from './scenario';

export interface Env {
  size: Size;
  theme: Theme;
  release: 1 | 'all';
  given?: string;
}

/**
 * One side of the comparison. The runner makes the browser context (viewport,
 * color scheme, reduced motion, UTC, en-US, `NOW` as the clock, no network); a
 * driver only shows its screen. Steps and measuring are the same code for both.
 */
export interface Driver {
  name: string;
  /**
   * Show the sample data (or the named `given` state) at `env.size`, with focus
   * where a person would find it: `dialog` and `narrow` show the dialog, `page`
   * the full page. The dialog is as wide as the window up to 720, and 680 high.
   */
  open(page: Page, env: Env): Promise<void>;
  /** How long nothing may change before the screen counts as still, in ms. Default 200. */
  quietFor?: number;
  /** What to measure on this side, where the screen is in another place than on the other. */
  root?: string;
  /** Steps only this side needs, after the scenario's own. */
  after?: Step[];
  /** A reason this side can no longer be trusted as it stands, if any. */
  stale?(): string | undefined;
}

/**
 * The new interface in its test page. `tags-65lg` implements this; until then
 * scenarios run on the prototype alone. It must:
 * - use the `data-part` names in `parts.ts`;
 * - mark the highlighted row with `data-on`, or point at it with `aria-activedescendant`;
 * - give selected rows `aria-selected="true"`, and put tooltip text in `data-tip`;
 * - ship the font as the family “Instrument Sans”, with no network use;
 * - serve every `given` state the scenarios ask for;
 * - resolve `open` only once the sample data is on screen. Later drawing is
 *   waited for only while it keeps coming within 200 ms;
 * - paint like the prototype, which is compared word by word, icon by icon and
 *   box by box, pseudo-elements and tab stops included. How the page is built is
 *   free (rebuilt.spec.ts), and menus and messages may be portaled to the body.
 *   Keep a pseudo-element that sits in the flow (a dot before a heading) one.
 */
export type ExtensionDriver = Driver & { name: 'extension' };
export const extensionDriver: ExtensionDriver | undefined = undefined;

/** The prototype's "today": 2026-12-24, 14:00. */
export const NOW = Date.UTC(2026, 11, 24, 14);

export const VIEWPORTS: Record<Size, { width: number; height: number }> = {
  dialog: { width: 720, height: 900 },
  page: { width: 1440, height: 900 },
  narrow: { width: 480, height: 900 },
};
