import { useState } from 'react';
import type { TabListItem, TabListTagSlot } from '../../../domain/tabs/list';

interface TagRackProps {
  slots: readonly TabListTagSlot[];
  /** In a workspace, how many tags are left out, and its name. The keys still reach them. */
  others?: { count: number; name: string; onToggle: () => void } | undefined;
  targets: readonly TabListItem[];
  onToggleTag: (name: string) => void;
  onHoverTag: (name: string | undefined) => void;
  onDropTag: (name: string) => void;
  onOpenShortcuts: () => void;
}

/**
 * 1–9 numbered tag rack (`tags-ozo1`): click or press ⌥1–⌥9 to toggle a tag on target pages,
 * hover to highlight matching rows, drop a dragged row onto a tag button.
 */
export function TagRack({
  slots,
  others,
  targets,
  onToggleTag,
  onHoverTag,
  onDropTag,
  onOpenShortcuts,
}: TagRackProps) {
  const [dropName, setDropName] = useState<string | undefined>();

  if (slots.length === 0 && !others) return null;

  const targetLabel =
    targets.length === 0
      ? 'a page'
      : targets.length === 1
        ? `“${targets[0]!.title}”`
        : `${targets.length} selected tabs`;

  return (
    <div className="keys" data-part="keys">
      <p>
        <span className="cap">
          <span className="soft">Press</span>{' '}
          <kbd className="kbd" data-part="kbd">
            ⌥
          </kbd>{' '}
          <span className="soft">and a number to tag</span> {targetLabel}
        </span>
        <span className="hint">
          <kbd className="kbd" data-part="kbd">
            space
          </kbd>{' '}
          peek
        </span>
        <span className="hint">
          <kbd className="kbd" data-part="kbd">
            ⌘K
          </kbd>{' '}
          actions
        </span>
        <button type="button" className="link hint" data-part="link" onClick={onOpenShortcuts}>
          All shortcuts
        </button>
      </p>
      <div className="keys-row">
        {slots.slice(0, 9).map((s) => {
          const allHave = targets.length > 0 && targets.every((t) => t.tags.includes(s.name));
          const someHave = !allHave && targets.some((t) => t.tags.includes(s.name));
          return (
            <button
              key={s.name}
              type="button"
              className={`key c-${s.color}${dropName === s.name ? ' drop-over' : ''}`}
              data-part="key"
              data-tag={s.name}
              aria-pressed={allHave ? 'true' : someHave ? 'mixed' : 'false'}
              title={`${s.name}: click, press Option+${s.slot}, or drop a tab here`}
              onClick={() => onToggleTag(s.name)}
              onMouseEnter={() => onHoverTag(s.name)}
              onMouseLeave={() => onHoverTag(undefined)}
              onDragOver={(e) => {
                e.preventDefault();
                setDropName(s.name);
              }}
              onDragLeave={() => setDropName((prev) => (prev === s.name ? undefined : prev))}
              onDrop={(e) => {
                e.preventDefault();
                setDropName(undefined);
                onDropTag(s.name);
              }}
            >
              <i>{s.slot}</i>
              <span>
                {s.emoji ? `${s.emoji} ` : ''}
                {s.name}
              </span>
            </button>
          );
        })}
        {others ? (
          <button type="button" className="link small" data-part="link" onClick={others.onToggle}>
            {others.count > 0
              ? `${others.count} other ${others.count === 1 ? 'tag' : 'tags'}`
              : `Only ${others.name}`}
          </button>
        ) : null}
      </div>
    </div>
  );
}
