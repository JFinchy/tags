import { useEffect, useMemo, useRef, useState } from 'react';
import type { MessageMap, PopoverContext } from '../background/messages';
import type { PaletteCommandItem } from '../domain/commands';
import type { TagColor } from '../domain/db';
import type { ParsedQuery, RankedResult } from '../domain/palette';
import { type Completion, parse } from '../domain/palette/parse';
import { cachedSend, type PaletteTransport } from './runtime-client';

export function completionAtCursor(
  input: string,
  cursor: number,
  chips: readonly string[]
): Completion | null {
  const at = Math.max(0, Math.min(cursor, input.length));
  const after = input.slice(at);
  if (after.length > 0 && !/^\s/u.test(after)) return null;
  return parse(input.slice(0, at), { committedChips: chips }).completion;
}

type QueryReply = MessageMap['palette.query']['result'];
type Suggestions = MessageMap['tags.suggest']['result'];

interface QueryState {
  reply?: QueryReply;
  commands?: PaletteCommandItem[];
  loading: boolean;
  error?: string;
  /** Only a current reply can drive Enter, pointer actions or bulk operations. */
  current: boolean;
}

const EMPTY_CHIPS: string[] = [];

const mark = (name: string) => {
  try {
    performance.mark(name);
  } catch {
    // Report-only instrumentation must never break a surface.
  }
};

export function usePaletteQuery(
  transport: PaletteTransport,
  input: string,
  chips: readonly string[],
  cursor?: number
) {
  const [nonce, setNonce] = useState(0);
  const [state, setState] = useState<QueryState>({ loading: true, current: false });
  const [suggestions, setSuggestions] = useState<Suggestions>([]);
  const generation = useRef(0);
  const suggestionGeneration = useRef(0);
  const chipsKey = JSON.stringify(chips);
  const stableChips = useMemo(() => JSON.parse(chipsKey) as string[], [chipsKey]);
  const isCommandMode = input.startsWith('>');
  const commandFilter = isCommandMode ? input.slice(1).trim() : '';
  const queryInput = isCommandMode ? '' : input;
  const effectiveChips = isCommandMode ? EMPTY_CHIPS : stableChips;
  const requestKey = isCommandMode
    ? JSON.stringify(['commands', commandFilter, nonce])
    : JSON.stringify(['palette', queryInput, chipsKey, nonce]);

  useEffect(() => {
    const own = ++generation.current;
    let alive = true;
    if (isCommandMode && commandFilter.length > 200) {
      setSuggestions((prev) => (prev.length === 0 ? prev : []));
      setState({ commands: [], loading: false, current: true });
      return () => {
        alive = false;
      };
    }
    setState((prev) =>
      prev.loading &&
      !prev.current &&
      prev.reply === undefined &&
      prev.commands === undefined &&
      prev.error === undefined
        ? prev
        : { loading: true, current: false }
    );
    setSuggestions((prev) => (prev.length === 0 ? prev : []));
    const timer = setTimeout(() => {
      mark('tagged:palette:input');
      if (isCommandMode) {
        const request = cachedSend(
          transport,
          'commands.list',
          { filter: commandFilter },
          requestKey
        );
        void request.then(
          (reply) => {
            if (!alive || generation.current !== own) return;
            mark('tagged:palette:results');
            setState({ commands: reply.commands, loading: false, current: true });
          },
          () => {
            if (!alive || generation.current !== own) return;
            setState({
              loading: false,
              current: true,
              error: 'Tagged could not load commands.',
            });
          }
        );
        return;
      }
      const request = cachedSend(
        transport,
        'palette.query',
        { input: queryInput, chips: effectiveChips },
        requestKey
      );
      void request.then(
        (reply) => {
          if (!alive || generation.current !== own) return;
          mark('tagged:palette:results');
          setState({ reply, loading: false, current: true });
        },
        () => {
          if (!alive || generation.current !== own) return;
          setState({
            loading: false,
            current: true,
            error: 'Tagged could not read your tabs and archive.',
          });
        }
      );
    }, 25);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [transport, isCommandMode, commandFilter, queryInput, effectiveChips, requestKey]);

  const effectiveCursor = cursor ?? input.length;
  const cursorCompletion = useMemo(
    () => (isCommandMode ? null : completionAtCursor(input, effectiveCursor, stableChips)),
    [input, isCommandMode, effectiveCursor, stableChips]
  );
  const completion = state.current ? cursorCompletion : null;
  const tagPrefix = completion?.kind === 'tag' ? completion.prefix : undefined;
  useEffect(() => {
    if (tagPrefix === undefined) {
      setSuggestions((prev) => (prev.length === 0 ? prev : []));
      return;
    }
    const own = ++suggestionGeneration.current;
    let alive = true;
    void cachedSend(transport, 'tags.suggest', { prefix: tagPrefix, limit: 8 }, tagPrefix).then(
      (found) => {
        if (alive && suggestionGeneration.current === own) setSuggestions(found);
      },
      () => {
        if (alive && suggestionGeneration.current === own) setSuggestions([]);
      }
    );
    return () => {
      alive = false;
    };
  }, [transport, tagPrefix]);

  const value = useMemo(
    () => ({
      query: state.reply?.query as ParsedQuery | undefined,
      results: (state.current ? state.reply?.results : undefined) as RankedResult[] | undefined,
      commands: (state.current ? state.commands : undefined) as PaletteCommandItem[] | undefined,
      tagColors: (state.current ? state.reply?.tagColors : undefined) as
        | Record<string, TagColor>
        | undefined,
      popoverContext: (state.current ? state.reply?.popoverContext : undefined) as
        | PopoverContext
        | undefined,
      now: (state.current ? state.reply?.now : undefined) as number | undefined,
      loading: state.loading,
      error: state.error,
      current: state.current,
      suggestions,
      refresh: () => setNonce((n) => n + 1),
    }),
    [state, suggestions]
  );
  return value;
}
