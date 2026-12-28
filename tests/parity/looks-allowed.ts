import type { Difference } from './compare';

/**
 * Where a finished screen looks different from the prototype on purpose. Nothing else may differ.
 * Each line is one exact difference, as the report prints it. One that no longer happens fails its
 * screens, so that it cannot hide the next.
 */
export type AllowedLook = Pick<Difference, 'kind' | 'part' | 'property' | 'expected' | 'actual'>;

export interface AllowedLooks {
  screens: string[];
  reason: string;
  /** The day the user said yes. `undefined`: nobody has yet. */
  approved: string | undefined;
  differences: AllowedLook[];
}

const TABS = 'beside “Tabs Tags Workspaces Site”';
const OPEN_FULL = `icon 0 0 24 24 path(d=M 15 3 h 6 v 6)path(d=m ${TABS}`;
const SMALLER = `icon 0 0 24 24 path(d=m 14 10 7 -7)path(d=M 2 ${TABS}`;
const SETTINGS = `icon 0 0 24 24 path(d=M 14 17 H 5)path(d=M 19 ${TABS}`;
const CLOSE = `icon 0 0 24 24 path(d=M 18 6 6 18)path(d=m 6  ${TABS}`;

const count = (part: string, expected: number, actual: number): AllowedLook => ({
  kind: 'count',
  part,
  expected: `${expected}`,
  actual: `${actual}`,
});
const at = (part: string, property: string, expected: string, actual: string): AllowedLook => ({
  kind: 'box',
  part,
  property,
  expected,
  actual,
});
const style = (part: string, property: string, expected: string, actual: string): AllowedLook => ({
  kind: 'style',
  part,
  property,
  expected,
  actual,
});

export const LOOKS_ALLOWED: AllowedLooks[] = [
  {
    screens: ['try-ask'],
    reason:
      'The icons are the websites’ own, which Chrome keeps. The test page has none of them, so it shows letters; the prototype has drawn logos.',
    approved: '2026-12-27',
    differences: [count('icon 0 0 24 24 path(d=m 21.538 1.1 -6.745 21. beside “Leave out”', 1, 0)],
  },
];

/**
 * Edges of fields, lists and switches are darker than the prototype's, so that they stand out 3 to 1
 * (approved 2026-12-27). Any box may have one, but only exactly this color and width.
 */
const RIM = { dark: 'rgba(148,149,152,255)', light: 'rgba(103,105,110,255)' };
const LINE = { dark: 'rgba(39,41,44,255)', light: 'rgba(226,227,229,255)' };
export const isDarkerEdge = (d: Difference): boolean =>
  d.kind === 'style' &&
  d.property === 'shadow' &&
  (['dark', 'light'] as const).some(
    (theme) =>
      (d.expected === `${LINE[theme]} 0px 0px 0px 1px inset` &&
        d.actual === `${RIM[theme]} 0px 0px 0px 1px inset`) ||
      (d.expected === 'none' && d.actual === `${RIM[theme]} 0px 0px 0px 1.5px inset`)
  );
