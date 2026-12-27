import { useEffect, useMemo, useRef, useState } from 'react';
import type { TagRow } from '../../../background/messages.tags';
import { TAG_COLORS, type TagColor } from '../../../domain/db';
import { sameTag } from '../../../domain/tags/match';
import type { PaletteTransport } from '../../runtime-client';
import { Button } from '../parts';
import { Screen } from '../Screen';
import { EmojiPicker } from './EmojiPicker';

interface TagEditorScreenProps {
  transport: PaletteTransport;
  /** Absent when creating a new tag. */
  existing?: TagRow;
  allTags: readonly TagRow[];
  onBack: () => void;
  onDone: (summary: string) => void;
}

/**
 * Create or edit a tag (`tags-54nb`): name (supports nested `/` paths), what it is for,
 * emoji (with suggestions & explicit "No emoji"), and color (or inherit from parent).
 */
export function TagEditorScreen({
  transport,
  existing,
  allTags,
  onBack,
  onDone,
}: TagEditorScreenProps) {
  const [name, setName] = useState(existing?.name ?? '');
  const [about, setAbout] = useState(existing?.about ?? '');
  const [emoji, setEmoji] = useState<string | undefined>(
    existing ? (existing.emoji ?? '') : undefined
  );
  const [color, setColor] = useState<TagColor>(existing?.color ?? 'blue');
  const [inheritColor, setInheritColor] = useState(Boolean(existing?.inherits));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [appliedName, setAppliedName] = useState<string | undefined>();
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    nameRef.current?.focus();
  }, []);

  const trimmed = name.trim();
  const isNested = trimmed.includes('/');
  const renamed = Boolean(existing && trimmed && !sameTag(existing.name, trimmed));

  const mergeTarget = useMemo(() => {
    if (!existing || !renamed) return undefined;
    return allTags.find((t) => sameTag(t.name, trimmed));
  }, [allTags, existing, renamed, trimmed]);

  const save = async () => {
    if (!trimmed || busy) return;
    setBusy(true);
    setError('');
    try {
      let targetName = appliedName ?? trimmed;
      if (!appliedName && existing && renamed) {
        const applied = await transport.send('tags.apply', {
          op: 'rename',
          name: existing.name,
          to: trimmed,
        });
        if (!applied.done) {
          setError(applied.summary);
          return;
        }
        targetName = applied.to ?? trimmed;
        if (mergeTarget) {
          onDone(applied.summary);
          return;
        }
        setAppliedName(targetName);
      }
      const res = await transport.send('tags.saveMeta', {
        name: targetName,
        about: about.trim() === '' ? null : about.trim(),
        emoji: emoji === undefined ? undefined : emoji === '' ? null : emoji,
        color: isNested && inheritColor ? null : color,
      });
      onDone(res.summary);
    } catch {
      setError(
        appliedName || (existing && renamed)
          ? 'Could not save tag details. Click Save to retry.'
          : 'Could not save that tag.'
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen title={existing ? `Edit #${existing.name}` : 'New tag'} onBack={onBack}>
      <form
        className="tags-form"
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            onBack();
          }
        }}
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {error ? (
          <p className="small bad" role="alert">
            {error}
          </p>
        ) : null}

        <label className="tags-field-label">
          Name
          <div className="field" data-part="field">
            <input
              ref={nameRef}
              type="text"
              aria-label="Name"
              placeholder="launch, or work/launch"
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={Boolean(appliedName)}
              required
            />
          </div>
        </label>

        {mergeTarget ? (
          <output className="small tags-warn">
            #{mergeTarget.name} already exists. Saving will merge #{existing?.name} into #
            {mergeTarget.name} ({existing?.count ?? 0} pages).
          </output>
        ) : null}

        <label className="tags-field-label">
          What it is for
          <div className="field" data-part="field">
            <input
              type="text"
              aria-label="What it is for"
              placeholder="Optional"
              value={about}
              onChange={(e) => setAbout(e.target.value)}
            />
          </div>
        </label>

        <EmojiPicker name={trimmed} color={color} value={emoji} onChange={setEmoji} />

        <div>
          <p className="small soft">Color</p>
          <fieldset className="swatches" aria-label="Color">
            {TAG_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                className={`sw c-${c}`}
                aria-label={c}
                aria-pressed={!inheritColor && color === c}
                onClick={() => {
                  setInheritColor(false);
                  setColor(c);
                }}
              />
            ))}
          </fieldset>
          {isNested ? (
            <label className="tags-check small">
              <input
                type="checkbox"
                checked={inheritColor}
                onChange={(e) => setInheritColor(e.target.checked)}
              />
              Take color from parent tag
            </label>
          ) : null}
        </div>

        <div className="tags-row-actions">
          <Button type="submit" variant="go" disabled={busy || !trimmed}>
            {mergeTarget
              ? `Merge into #${mergeTarget.name}`
              : existing
                ? 'Save changes'
                : 'Make tag'}
          </Button>
          <Button onClick={onBack}>Cancel</Button>
        </div>
      </form>
    </Screen>
  );
}
