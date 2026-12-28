/**
 * The `ui.next` switch: which interface the pages start (docs/reset/2026-12-ui-plan.md, UI-6). The
 * new one, unless the person went back to the old one on this device, which stores exactly
 * `false`. In `storage.local`: each device chooses for itself. Reset forgets the choice; export and
 * import leave it out. It goes when the old interface does (`tags-36s6`).
 */
export const UI_NEXT_KEY = 'ui.next';

/** `true` while somebody who knew the old interface has not been told what moved where. */
export const UI_MOVED_KEY = 'ui.moved';

/** The part of `storage.local` the switch needs. */
export interface SwitchArea {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

/** Never rejects: a storage failure leaves the old interface. */
export async function readUiNext(area: SwitchArea): Promise<boolean> {
  try {
    return (await area.get(UI_NEXT_KEY))[UI_NEXT_KEY] !== false;
  } catch {
    return false;
  }
}

/** On install there is nothing to explain; the first update after that asks for the note, once. */
export async function noteMoved(area: SwitchArea, reason: string): Promise<void> {
  if (reason !== 'install' && reason !== 'update') return;
  if ((await area.get(UI_MOVED_KEY))[UI_MOVED_KEY] !== undefined) return;
  await area.set({ [UI_MOVED_KEY]: reason === 'update' });
}
