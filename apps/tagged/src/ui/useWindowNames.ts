import { useRef } from 'react';
import type { RankedResult } from '../domain/palette';

/**
 * Window ids mean nothing to a person. The current window is "This window"; the others are
 * numbered from 2 as they are first listed, and keep their number while the palette is open.
 */
export function useWindowNames(results: readonly RankedResult[], current?: number) {
  const numbers = useRef(new Map<number, number>());
  if (current !== undefined) {
    const listed = results.flatMap((r) => (r.kind === 'tab' ? [r.tab.windowId] : []));
    for (const id of [...listed].sort((a, b) => a - b)) {
      if (id !== current && !numbers.current.has(id)) {
        numbers.current.set(id, numbers.current.size + 2);
      }
    }
  }
  return (id: number): string => {
    if (current === undefined) return 'Window';
    return id === current ? 'This window' : `Window ${numbers.current.get(id)}`;
  };
}
