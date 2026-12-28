import type { SeenPage } from '../../../domain/tabs/list';
import { LinkButton } from '../parts';

/** "Yesterday, 5:41 PM": when an earlier session was. */
export function sessionTime(at: number, now: number): string {
  const day = (t: number) => new Date(t).setHours(0, 0, 0, 0);
  const days = Math.round((day(now) - day(at)) / 86_400_000);
  const date = new Date(at);
  const name =
    days === 0
      ? 'today'
      : days === 1
        ? 'yesterday'
        : days > 1 && days < 7
          ? date.toLocaleDateString('en-US', { weekday: 'long' })
          : date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  return `${name}, ${date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;
}

export const seenDetail = (p: SeenPage, now: number) =>
  `Open ${sessionTime(p.takenAt, now)}, not saved. ${p.site}`;

export const resultCount = (found: number, seen: number) => {
  const n = found + seen;
  return `${n} ${n === 1 ? 'result' : 'results'}${seen ? `, ${seen} not saved` : ''}`;
};

/** The day a search is about, and the way back to searching for the word itself. */
export function WhenLine({
  when,
  onWord,
  onDate,
}: {
  when: { word: string; label: string } | undefined;
  onWord: (word: string) => void;
  onDate: () => void;
}) {
  if (!when) return <LinkButton onClick={onDate}>Use it as a date</LinkButton>;
  return (
    <span className="whenline">
      <span className="badge fill c-green" data-part="badge">
        {when.label}
      </span>
      <LinkButton onClick={() => onWord(when.word)}>
        Search for the word “{when.word}” instead
      </LinkButton>
    </span>
  );
}
