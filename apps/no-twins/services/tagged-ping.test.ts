import { describe, expect, it, vi } from 'vitest';
import { answerTaggedPing } from './tagged-ping';

describe('answerTaggedPing', () => {
  const state = vi.fn(async () => ({ version: '0.2.0', dedupeEnabled: true }));

  it('answers the ping with only the app, version and enabled flag', async () => {
    await expect(answerTaggedPing({ type: 'tagged-ping' }, state)).resolves.toEqual({
      app: 'no-twins',
      version: '0.2.0',
      dedupeEnabled: true,
    });
  });

  it('reports a disabled No Twins', async () => {
    const off = async () => ({ version: '0.2.0', dedupeEnabled: false });
    await expect(answerTaggedPing({ type: 'tagged-ping' }, off)).resolves.toMatchObject({
      dedupeEnabled: false,
    });
  });

  it.each([
    undefined,
    null,
    'tagged-ping',
    42,
    [],
    {},
    { type: 'GET_STATE' },
    { type: 'UPDATE_SETTINGS', payload: { enabled: false } },
    { type: 'tagged-ping', extra: 1 },
    { type: 'Tagged-Ping' },
  ])('ignores anything else (%j) without reading any state', (message) => {
    state.mockClear();
    expect(answerTaggedPing(message, state)).toBeUndefined();
    expect(state).not.toHaveBeenCalled();
  });
});
