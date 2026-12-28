import { describe, expect, it } from 'vitest';
import { FULL_SPOTS, type FullSpot, fullHash } from '../../background/full-spots';
import { routeOf } from '../FullTabShell';
import { placeAt } from './places';
import { parseTabsHash } from './tabs/helpers';

const OLD = [
  '#merged',
  '#performance',
  '#reading',
  '#settings',
  '#setup',
  '#shelf',
  '#sites',
  '#snapshots',
  '#snoozed',
  '#tags',
  '#tidy',
  '#welcome',
  '#workspaces',
];

describe('placeAt', () => {
  it('has a place for every view of the old interface', () => {
    // Each really is one there: a view that is renamed or added must be listed here too.
    expect(new Set(OLD.map(routeOf)).size).toBe(OLD.length - 1);
    for (const hash of OLD) expect(placeAt(hash), hash).toBeDefined();
    expect(placeAt('#shelf')).toEqual({ sub: { kind: 'settings', screen: 'idle' } });
    expect(placeAt('#sites?add=example.com')).toEqual({ site: 'rules' });
    expect(parseTabsHash(placeAt('#snoozed')?.hash ?? '').filter).toBe('snoozed');
    expect(parseTabsHash(placeAt('#reading')?.hash ?? '').filter).toBe('reading');
  });

  it('has a place for every spot the dialog may send someone to, but the first screen', () => {
    for (const spot of Object.keys(FULL_SPOTS) as FullSpot[]) {
      if (spot === 'news') expect(placeAt(fullHash(spot))).toBeUndefined();
      else expect(placeAt(fullHash(spot)), spot).toBeDefined();
    }
  });

  it('leads from the dialog’s Stored data to the full page’s', () => {
    expect(placeAt(fullHash('stored-data'))).toEqual({ site: 'stored' });
  });

  it('keeps a search as it was typed', () => {
    const at = (hash: string) => parseTabsHash(placeAt(hash)?.hash ?? '').query;
    expect(at('#search?q=a%20%26%20b%23c')).toBe('a & b#c');
    expect(placeAt('#search')).toEqual({ hash: '#tabs' });
  });

  it('leaves the list’s own address and anything unknown alone', () => {
    for (const hash of [
      '',
      '#',
      '#tabs',
      '#tabs?filter=saved',
      '#nope',
      '#toString',
      '#searching',
    ]) {
      expect(placeAt(hash), hash).toBeUndefined();
    }
  });
});
