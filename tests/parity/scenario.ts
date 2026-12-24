/**
 * One scenario per prototype screen: the same steps run on the prototype and on
 * the new interface, and both must match `expect` and each other.
 *
 * How to add one:
 * 1. Find your screen in docs/reset/mockups/2026-12-ui-screens.json; `screen` is
 *    its text there, exactly. An entry with an `id` is a demo state: `given: id`
 *    starts in it.
 * 2. Open docs/reset/mockups/2026-12-ui-v2.html?bare&release=1 in Chrome at
 *    720 wide (drop `release=1` for a release 2 or M4.5 screen, and set
 *    `release: 'all'`). Do the steps by hand; the inspector shows `data-part`.
 * 3. Write scenarios/<name>.ts exporting `scenario: Scenario`, `name` as the file.
 *    `expect` is what is true after the steps and was not before them.
 * 4. Set `scenario` in that screen's entry to the file's path.
 * 5. Run `pnpm test:parity scenarios`; `pnpm exec playwright show-report` has the
 *    pictures.
 *
 * A part is written `name`, `name[2]` or `name:"text"`, and a space looks inside
 * the part before it: `row[1] tag[0]`. Names are the `data-part` attributes
 * (parts.ts). Keys are Playwright's (`ArrowDown`, `Space`, `Alt+Digit2`).
 *
 * A difference the user has agreed to goes in `allowedDifferences` in the screens
 * file, with the values as the failure prints them (`Allowed` in compare.ts).
 */
export type Size = 'dialog' | 'page' | 'narrow';
export type Theme = 'dark' | 'light';

type Act =
  | { press: string }
  | { type: string }
  | { click: string }
  | { hover: string }
  | { rightClick: string }
  /** Wait until this part is on screen, for what arrives late (a tooltip). */
  | { waitFor: string };

/** Every step but a wait must change what is on screen, or say why it does not. */
export type Step = Act & { noChange?: string };

export interface Scenario {
  /** File name without `.ts`; also the key for allowed differences. */
  name: string;
  /** The entry in docs/reset/mockups/2026-12-ui-screens.json. */
  screen: string;
  /** 1 hides release 2 and M4.5. Default 1. */
  release?: 1 | 'all';
  /** A named state both sides set up from the sample data. Default: the sample data as it comes. */
  given?: string;
  sizes: Size[];
  themes: Theme[];
  steps: Step[];
  /** The part that is compared. Default: the dialog when it shows, else the full page. */
  root?: string;
  /** Compare only these part names. Default: every named part inside the root. */
  parts?: string[];
  expect?: {
    /** Titles of the rows, from the top, as far as listed. */
    rows?: string[];
    /** Part name of the focused element. */
    focus?: string;
    /** Title of the highlighted row. */
    highlight?: string;
    message?: RegExp;
    /** Each must be on screen. */
    words?: string[];
  };
}
