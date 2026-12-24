import type { TaggedDb } from '../db';

/**
 * Where the person is in the setup: one `meta` row. It holds no page data, only the step and what
 * is needed to take Tidy's groups back after the tab was closed.
 */
export const SETUP_KEY = 'setup.state';
/** Steps 0 to 5, then the summary. */
export const LAST_STEP = 6;

export const SETUP_STATUSES = ['new', 'active', 'done'] as const;

export interface SetupState {
  step: number;
  /** `new`: never moved past the first screen. `active`: left partway. `done`: finished or dismissed. */
  status: (typeof SETUP_STATUSES)[number];
  /** The last grouping of step 3: its Undo id and its sentence of counts. */
  tidy?: { id: string; summary: string };
}

export interface SetupPatch {
  step?: number;
  status?: SetupState['status'];
  tidy?: SetupState['tidy'] | null;
}

export async function readSetup(db: TaggedDb): Promise<SetupState> {
  const value = (await db.meta.get(SETUP_KEY))?.value as SetupState | undefined;
  return value ?? { step: 0, status: 'new' };
}

export function saveSetup(db: TaggedDb, patch: SetupPatch): Promise<SetupState> {
  return db.transaction('rw', db.meta, async () => {
    const { tidy, ...rest } = patch;
    const next: SetupState = { ...(await readSetup(db)), ...rest };
    if (tidy === null) delete next.tidy;
    else if (tidy !== undefined) next.tidy = tidy;
    await db.meta.put({ key: SETUP_KEY, value: next });
    return next;
  });
}
