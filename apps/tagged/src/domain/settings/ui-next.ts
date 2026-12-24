/**
 * The `ui.next` switch: which interface the pages start, while the new one is being built
 * (docs/reset/2026-12-ui-plan.md). In `storage.local`, so turning it on for one device does not
 * put an unfinished interface on the others. Off unless it is exactly `true`. Reset turns it off;
 * export and import leave it out, as a per-device preview switch that UI-6 removes.
 *
 * Not offered in any settings screen yet, on purpose: the new dialog has no focus or click guard
 * against the website under it until tags-wj8e (src/ui/ui-switch.offer.test.ts).
 */
export const UI_NEXT_KEY = 'ui.next';

/** The part of `storage.local` the switch needs. */
export interface SwitchArea {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

/** Never rejects: a storage failure leaves the old interface. */
export async function readUiNext(area: SwitchArea): Promise<boolean> {
  try {
    return (await area.get(UI_NEXT_KEY))[UI_NEXT_KEY] === true;
  } catch {
    return false;
  }
}
