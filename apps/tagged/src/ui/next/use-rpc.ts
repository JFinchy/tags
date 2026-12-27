import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChangeArea } from '../../background/live-signal';
import type { MessageMap, MessageOp } from '../../background/messages';
import type { PaletteTransport } from '../runtime-client';
import { onLiveChange } from './live';

type Result<K extends MessageOp> = MessageMap[K]['result'];

export interface Loaded<T> {
  value?: T;
  failed: boolean;
  /** Reads again; the newest answer wins, whatever order they arrive in. */
  load: () => Promise<void>;
  set: (value: T) => void;
}

/** One message's answer, read again when `areas` change in another window. */
export function useLoad<K extends MessageOp>(
  transport: PaletteTransport,
  op: K,
  areas: readonly ChangeArea[] = [],
  args: MessageMap[K]['args'] = {} as MessageMap[K]['args']
): Loaded<Result<K>> {
  const [value, setValue] = useState<Result<K>>();
  const [failed, setFailed] = useState(false);
  const latest = useRef(0);
  const argsKey = JSON.stringify(args);
  const areasKey = areas.join();

  const load = useCallback(async () => {
    latest.current += 1;
    const own = latest.current;
    try {
      const next = await transport.send(op, JSON.parse(argsKey));
      if (own !== latest.current) return;
      setValue(next);
      setFailed(false);
    } catch {
      if (own === latest.current) setFailed(true);
    }
  }, [transport, op, argsKey]);

  useEffect(() => {
    void load();
    const off = areasKey
      ? onLiveChange(areasKey.split(',') as ChangeArea[], () => void load())
      : undefined;
    return () => {
      latest.current += 1; // an answer still on its way is for a screen that is gone
      off?.();
    };
  }, [load, areasKey]);

  const set = useCallback((next: Result<K>) => {
    latest.current += 1;
    setValue(next);
  }, []);
  return { value, failed, load, set };
}

export interface Said {
  text: string;
  undo?: () => Promise<Said | string>;
}

export const FAILED = 'That did not work. Nothing was changed.';

/** Runs one change at a time and keeps what to say about it. */
export function useRun() {
  const [said, setSaid] = useState<Said>();
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const run = useCallback(
    async (work: () => Promise<Said | string | undefined>, failed: string = FAILED) => {
      if (running.current) return;
      running.current = true;
      setBusy(true);
      try {
        const done = await work();
        setSaid(typeof done === 'string' ? { text: done } : done);
      } catch {
        setSaid({ text: failed });
      } finally {
        running.current = false;
        setBusy(false);
      }
    },
    []
  );
  return { said, busy, run, setSaid };
}
