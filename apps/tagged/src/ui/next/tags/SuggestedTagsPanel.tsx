import type { TagSuggestionItem } from '../../../background/messages.tags';
import type { TagColor } from '../../../domain/db';
import { Button, Tag } from '../parts';

interface SuggestedTagsPanelProps {
  items: readonly TagSuggestionItem[];
  tagColors: Record<string, TagColor>;
  busy: boolean;
  onAdd: (item: TagSuggestionItem) => void;
  onRefuse: (item: TagSuggestionItem) => void;
  onAddAll: () => void;
}

/**
 * Local tag suggestions panel (`tags-8jfy`): shows each suggestion with its reason,
 * Add, Not this (persists in refusals), and Add them all. Nothing is tagged without a click.
 */
export function SuggestedTagsPanel({
  items,
  tagColors,
  busy,
  onAdd,
  onRefuse,
  onAddAll,
}: SuggestedTagsPanelProps) {
  return (
    <section className="suggest" aria-label="Suggested tags">
      <h3>Suggested tags</h3>
      {items.length === 0 ? (
        <p className="soft small">Nothing to suggest right now.</p>
      ) : (
        <>
          {items.map((it) => (
            <div key={`${it.key}:${it.tag}`} className="sort">
              <span className="what">
                <b dir="auto">{it.title}</b>
                <small>{it.reason}</small>
              </span>
              <Tag name={it.tag} color={tagColors[it.tag]} size="sm" />
              <Button disabled={busy} onClick={() => onAdd(it)}>
                Add
              </Button>
              <button
                type="button"
                className="link small"
                data-part="link"
                disabled={busy}
                onClick={() => onRefuse(it)}
              >
                Not this
              </button>
            </div>
          ))}
          <div className="tags-row-actions">
            <Button variant="go" disabled={busy} onClick={onAddAll}>
              Add them all
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
