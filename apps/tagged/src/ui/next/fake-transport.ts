import { vi } from 'vitest';
import type { PaletteTransport } from '../runtime-client';
import type { Perms } from './perms';

type Answer = unknown | ((args: never) => unknown);

/** For tests: answers by operation, and throws for one nobody expected. */
export function fakeTransport(answers: Record<string, Answer>) {
  const listeners = new Set<(event: unknown) => void>();
  const send = vi.fn(async (op: string, args: unknown) => {
    if (!(op in answers)) throw new Error(`no answer for ${op}`);
    const answer = answers[op];
    return typeof answer === 'function' ? answer(args as never) : answer;
  });
  return {
    send,
    answers,
    transport: { send } as unknown as PaletteTransport,
    argsOf: (op: string) => send.mock.calls.filter(([o]) => o === op).map(([, a]) => a),
    listeners,
  };
}

/** Chrome's permission prompts. `order` shows whether a prompt came before any message. */
export function fakePerms(granted: boolean, says = true) {
  return {
    contains: vi.fn(async () => granted),
    request: vi.fn(async () => says),
    remove: vi.fn(async () => true),
    onChange: vi.fn(() => () => undefined),
  } satisfies Perms;
}
