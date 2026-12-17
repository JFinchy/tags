import { describe, expect, it } from 'vitest';
import { noSkips } from '../domain/bulk';
import { RESTORE_LOCK } from '../domain/snapshots';
import { STASH_LOCK } from '../platform/locks';
import { makeEnv } from '../test-support/env';
import { runBulkUndo, summariseBulkClose } from './bulk';

describe('summariseBulkClose', () => {
  const closed = (extra: object, skipped = noSkips()) =>
    ({
      status: 'closed',
      closed: 3,
      skipped,
      changed: 0,
      failed: 0,
      undoId: 'u',
      snapshotId: 's',
      ...extra,
    }) as const;

  it('says how many tabs were left open because they cannot be reopened', () => {
    expect(summariseBulkClose(closed({}, { ...noSkips(), unrecoverable: 2 })).summary).toBe(
      "Closed 3 tabs · left 2 tabs open that can't be reopened"
    );
    expect(
      summariseBulkClose(closed({}, { ...noSkips(), unrecoverable: 1, pinned: 1 })).summary
    ).toBe("Closed 3 tabs · left open: 1 pinned · left 1 tab open that can't be reopened");
  });

  it('says so when that is all there was', () => {
    expect(
      summariseBulkClose({
        status: 'nothing',
        skipped: { ...noSkips(), unrecoverable: 2 },
      }).summary
    ).toBe("No tabs to close (left 2 tabs open that can't be reopened).");
  });

  it('offers Undo only when a tab closed', () => {
    expect(summariseBulkClose(closed({})).undo).toEqual({ id: 'u' });
    expect(summariseBulkClose(closed({ closed: 0 })).undo).toBeUndefined();
  });
});

describe('runBulkUndo locks', () => {
  it('waits for a snapshot restore in progress (the restore lock), and the stash lock', async () => {
    const e = makeEnv();
    try {
      const deps = { api: e.api, db: e.db, locks: e.locks, now: e.now } as never;
      for (const lock of [RESTORE_LOCK, STASH_LOCK]) {
        let release: () => void = () => undefined;
        const held = e.locks.request(
          lock,
          () =>
            new Promise<void>((resolve) => {
              release = resolve;
            })
        );
        let done = false;
        const undo = runBulkUndo(deps, 'x').then(() => {
          done = true;
        });
        for (let i = 0; i < 20; i += 1) await Promise.resolve();
        await new Promise((r) => setTimeout(r, 20));
        expect(done, `undo must wait for ${lock}`).toBe(false);
        release();
        await held;
        await undo;
        expect(done).toBe(true);
      }
    } finally {
      e.close();
    }
  });
});
