import { useState } from 'react';
import type { TabListItem } from '../../../domain/tabs/list';
import { problemText, sourceText } from '../../ai-problem';
import type { PaletteTransport } from '../../runtime-client';
import { Button, Tag, TagSuggest } from '../parts';
import { Screen } from '../Screen';
import { usePageTags, useTagOptions } from '../tag-source';
import { tagNamesFromInput } from './helpers';

interface TagPickerScreenProps {
  transport: PaletteTransport;
  targets: ReadonlyArray<Pick<TabListItem, 'url' | 'title' | 'tags'>>;
  /** In a workspace: its name and the tags to offer without being asked. */
  within?: { name: string; tags: readonly string[] } | undefined;
  onBack: () => void;
  onDone: (summary: string) => void;
}

/**
 * Add tags screen reusing `TagSuggest`, `useTagOptions`, and `usePageTags` (`tags-b2y9`, `tags-mhr6`, `tags-ozo1`).
 */
export function TagPickerScreen({
  transport,
  targets,
  within,
  onBack,
  onDone,
}: TagPickerScreenProps) {
  const [draft, setDraft] = useState<string[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const first = targets.length === 1 ? targets[0] : undefined;
  const all = useTagOptions(transport, first?.url);
  const options = within
    ? all.map((t) => (within.tags.includes(t.name) ? t : { ...t, outside: within.name }))
    : all;
  const { offers, reportCorrections } = usePageTags(
    transport,
    first ? { url: first.url, title: first.title, tagNames: first.tags } : undefined
  );

  const addDraft = (names: readonly string[]) => {
    setDraft((prev) => [...new Set([...prev, ...names])]);
    setInput('');
  };

  const apply = async () => {
    const extra = tagNamesFromInput(input);
    const all = [...new Set([...draft, ...extra])];
    if (all.length === 0 || busy) return;
    setBusy(true);
    setError('');
    try {
      for (const t of targets) {
        const merged = [...new Set([...t.tags, ...all])];
        await transport.send('tags.tagPage', { url: t.url, title: t.title, tags: merged });
      }
      if (first) reportCorrections(all[0]);
      onDone(
        `Added ${all.map((n) => `#${n}`).join(' ')} to ${targets.length === 1 ? `“${targets[0]!.title}”` : `${targets.length} pages`}.`
      );
    } catch {
      setError('Could not add tags to all pages.');
    } finally {
      setBusy(false);
    }
  };

  const suggested = [...new Set(offers.flatMap((o) => o.tags))].filter((n) => !draft.includes(n));

  const model = offers.find((o) => o.kind === 'model');
  const from = model?.problem
    ? problemText(model.problem)
    : model?.tags.some((n) => suggested.includes(n))
      ? `${sourceText(model.source, model.model)}.`
      : '';

  return (
    <Screen title="Add tags" onBack={onBack} unsaved={draft.length > 0}>
      <div className="tabs-form">
        <p className="soft">
          To {targets.length === 1 ? `“${targets[0]!.title}”` : `${targets.length} pages`}
        </p>
        {error ? (
          <p className="small" role="alert">
            {error}
          </p>
        ) : null}

        {draft.length > 0 ? (
          <div className="tabs-form-row">
            {draft.map((n) => (
              <Tag
                key={n}
                name={n}
                onRemove={() => setDraft((prev) => prev.filter((x) => x !== n))}
              />
            ))}
          </div>
        ) : null}

        <TagSuggest
          kind="draft"
          tags={options}
          value={input}
          onChange={setInput}
          onTake={(name) => addDraft([name])}
          used={draft}
          ariaLabel="Tags"
          placeholder="Type any tag"
          autoFocus
        />

        {suggested.length > 0 ? (
          <div className="tabs-form-row small">
            <span className="soft">Suggested:</span>
            {suggested.slice(0, 6).map((n) => (
              <button
                key={n}
                type="button"
                className="link"
                data-part="link"
                onClick={() => addDraft([n])}
              >
                #{n}
              </button>
            ))}
          </div>
        ) : null}
        <output className="soft small">{from}</output>

        <div className="tabs-form-row">
          <Button
            variant="go"
            disabled={busy || (draft.length === 0 && !input.trim())}
            onClick={() => void apply()}
          >
            {draft.length > 0
              ? `Add ${draft.length} ${draft.length === 1 ? 'tag' : 'tags'}`
              : 'Add tags'}
          </Button>
          <Button onClick={onBack}>Cancel</Button>
        </div>
      </div>
    </Screen>
  );
}
