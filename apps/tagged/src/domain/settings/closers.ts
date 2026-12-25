/**
 * A file never makes Tagged close more tabs than it does now without the person being told (§7.16
 * rule 8). What would is left out of an import and named in its report; nothing else is.
 */
import { DUPLICATE_MATCH_MODES } from '@tag-manager/url';
import type { SiteRule } from '../sites/types';
import { parseDeveloperSettings } from './developer-settings';
import { parseDuplicateSettings } from './duplicates-settings';
import { parsePerformanceSettings } from './performance-settings';
import { parseShelfSettings } from './shelf-settings';

/** Which things close tabs on this device now. */
export interface Closing {
  shelf: boolean;
  duplicates: boolean;
  memory: boolean;
}

export const closingAction = (action: unknown): boolean =>
  action === 'jump' || action === 'close-old';

export function closingNow(stored: unknown, rules: readonly SiteRule[]): Closing {
  return {
    shelf: parseShelfSettings(stored).enabled,
    duplicates:
      closingAction(parseDuplicateSettings(stored).action) ||
      rules.some((r) => closingAction(r.duplicates?.action)),
    memory: parsePerformanceSettings(stored).memory.action === 'shelve-untagged',
  };
}

/** Later in the list closes more. */
const more = (order: readonly unknown[], to: unknown, from: unknown) =>
  order.indexOf(to) > order.indexOf(from);
/** A number where `off` or `never` (`null`) stands for the end of the scale. */
const or = (v: unknown, end: number) => (typeof v === 'number' ? v : end);

type Test = (to: unknown, from: unknown, c: Closing) => boolean;

/** Both sides of the developer switches: on widens duplicates, off un-tags a sub-page. */
const identity: Test = (to, _from, c) => (to ? c.duplicates : c.shelf || c.memory);
const sooner: Test = (to, from, c) => c.shelf && or(to, Infinity) < or(from, Infinity);

/** Settings that can close more. Asked only when the file's value differs from the one here. */
const CLOSES: Record<string, Test> = {
  'shelf.enabled': (to) => to === true,
  'shelf.untaggedIdleMs': sooner,
  'shelf.taggedIdleMs': sooner,
  'shelf.groups': (to, from, c) => c.shelf && more(['never', 'unit', 'tab'], to, from),
  'developer.enabled': identity,
  'developer.subPagesAsOne': identity,
  'developer.providers': identity,
  'duplicates.action': (to) => closingAction(to),
  'duplicates.match': (to, from, c) => c.duplicates && more(DUPLICATE_MATCH_MODES, to, from),
  'memory.action': (to) => to === 'shelve-untagged',
  // Pressure also turns low power on, which hurries Shelf.
  'memory.freeThreshold': (to, from, c) => (c.memory || c.shelf) && or(to, 0) > or(from, 0),
  'memory.tabBudget': (to, from, c) => c.memory && or(to, Infinity) < or(from, Infinity),
  // Low power makes Shelf run four times sooner.
  'lowPower.mode': (to, from, c) => c.shelf && more(['off', 'auto', 'on'], to, from),
  'lowPower.cpuThreshold': sooner,
  'lowPower.battery': (to, from, c) => c.shelf && more(['off', 0.2, 'unplugged'], to, from),
};

export function wouldCloseMore(id: string, to: unknown, from: unknown, c: Closing): boolean {
  return to !== from && (CLOSES[id]?.(to, from, c) ?? false);
}

type RuleInput = Omit<SiteRule, 'id' | 'createdAt' | 'updatedAt' | 'extra'>;

/**
 * A rule from a file without the options that would close more here. A narrower rule overrides a
 * broader one field by field, so a harmless-looking `default` or `private: false` can too.
 */
export function harmlessRule(
  rule: RuleInput,
  c: Closing,
  here: readonly SiteRule[]
): { rule: RuleInput; limited: boolean } {
  const out = { ...rule };
  const d = { ...rule.duplicates };
  if (closingAction(d.action)) delete d.action;
  if (c.duplicates && d.match !== 'exact') delete d.match;
  if (Object.keys(d).length > 0) out.duplicates = d;
  else delete out.duplicates;
  if ((c.shelf || c.memory) && out.shelf !== 'never') delete out.shelf;
  if (c.memory && out.memory !== 'keep-loaded') delete out.memory;
  if (out.private === false && here.some((r) => r.private === true)) delete out.private;
  return { rule: out, limited: JSON.stringify(out) !== JSON.stringify(rule) };
}
