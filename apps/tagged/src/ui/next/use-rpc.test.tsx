// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { fakeTransport } from './fake-transport';
import { FAILED, useLoad, useRun } from './use-rpc';

afterEach(cleanup);

describe('reading and changing', () => {
  it('the newest answer wins when the older one arrives last', async () => {
    const answers: Array<(v: unknown) => void> = [];
    const t = fakeTransport({ 'health.duplicates': () => new Promise((r) => answers.push(r)) });
    const { result } = renderHook(() => useLoad(t.transport, 'health.duplicates'));
    act(() => void result.current.load());
    await waitFor(() => expect(answers).toHaveLength(2));
    await act(async () => answers[1]?.({ groups: ['new'] }));
    await act(async () => answers[0]?.({ groups: ['old'] }));
    expect(result.current.value).toEqual({ groups: ['new'] });
  });
  it('keeps what is shown when reading again fails, and says so', async () => {
    const t = fakeTransport({ 'health.duplicates': { groups: [] } });
    const { result } = renderHook(() => useLoad(t.transport, 'health.duplicates'));
    await waitFor(() => expect(result.current.value).toBeTruthy());
    delete t.answers['health.duplicates'];
    await act(() => result.current.load());
    expect(result.current).toMatchObject({ failed: true, value: { groups: [] } });
  });
  it('a second press while one is running does nothing', async () => {
    const { result } = renderHook(() => useRun());
    let ran = 0;
    let finish = () => {};
    const work = () => {
      ran++;
      return new Promise<string>((r) => {
        finish = () => r('Done.');
      });
    };
    act(() => {
      void result.current.run(work);
      void result.current.run(work);
    });
    await act(async () => finish());
    expect(ran).toBe(1);
    expect(result.current.said?.text).toBe('Done.');
  });
  it('a failure is said, and the next change can run', async () => {
    const { result } = renderHook(() => useRun());
    await act(() => result.current.run(async () => Promise.reject(new Error('x'))));
    expect(result.current).toMatchObject({ busy: false, said: { text: FAILED } });
  });
});
