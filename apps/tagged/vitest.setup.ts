import { afterEach } from 'vitest';

// Tests build their own fakes and pass their own IDBFactory to Dexie, so there is no shared
// state to reset between tests. This file is the hook for the Testing Library cleanup.
afterEach(async () => {
  if (typeof document !== 'undefined') {
    const { cleanup } = await import('@testing-library/react');
    cleanup();
  }
});
