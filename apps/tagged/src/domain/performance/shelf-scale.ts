import type { ChromeApi } from '../../platform/chrome-api';
import { readShelfSettings, type SettingsRead, type ShelfSettings } from '../settings';
import { isLowPowerOn } from './low-power';

/**
 * "Shelf runs 4x sooner" while low power is on (§7.14). Both idle times divide by 4, so untagged
 * 24h becomes 6h and tagged 7d about 42h. `null` (never shelve tagged tabs) stays `null`; a site
 * rule's own `fast`, `slow` or `never` is the person's explicit choice for that site and is left as
 * it is. The warning lead time and the sweep interval are unchanged.
 *
 * This ONLY scales; it never turns Shelf on: `enabled` is copied as it is, so a Shelf that is off
 * stays off in low power.
 */

export const LOW_POWER_SHELF_DIVISOR = 4;

export function scaleShelfForLowPower(settings: ShelfSettings): ShelfSettings {
  return {
    ...settings,
    untaggedIdleMs: Math.floor(settings.untaggedIdleMs / LOW_POWER_SHELF_DIVISOR),
    taggedIdleMs:
      settings.taggedIdleMs === null
        ? null
        : Math.floor(settings.taggedIdleMs / LOW_POWER_SHELF_DIVISOR),
  };
}

/**
 * The Shelf settings the sweep, the group decision and the warnings should use: what was configured,
 * scaled when low power is on. Never rejects (as `readShelfSettings`). The settings UI keeps reading
 * the configured values, so low power never rewrites what the person chose.
 */
export async function readEffectiveShelfSettings(api: ChromeApi): Promise<SettingsRead> {
  const read = await readShelfSettings(api);
  if (!read.settings.enabled) return read;
  return (await isLowPowerOn(api))
    ? { ...read, settings: scaleShelfForLowPower(read.settings) }
    : read;
}
