import { useEffect, useRef, useState } from 'react';
import type { WorkspacePreview, WorkspaceView } from '../../../background/messages.workspaces';
import { TAG_COLORS, type TagColor } from '../../../domain/db';
import type { PaletteTransport } from '../../runtime-client';
import { Button, Tag, TagSuggest } from '../parts';
import { Screen } from '../Screen';
import { useTagOptions } from '../tag-source';
import { EmojiPicker, shownEmoji } from '../tags/EmojiPicker';

interface WorkspaceEditorScreenProps {
  transport: PaletteTransport;
  existing?: WorkspaceView;
  onBack: () => void;
  onDone: (summary: string) => void;
}

/**
 * Create or edit a workspace (`tags-4f94`, `tags-54nb`): name (<= 100 chars), include & leave-out
 * tags via `TagSuggest`, live `workspaces.preview`, shared `EmojiPicker`, and color swatches.
 */
export function WorkspaceEditorScreen({
  transport,
  existing,
  onBack,
  onDone,
}: WorkspaceEditorScreenProps) {
  const [name, setName] = useState(existing?.name ?? '');
  const [include, setInclude] = useState<string[]>(existing?.include ?? []);
  const [exclude, setExclude] = useState<string[]>(existing?.exclude ?? []);
  const [incInput, setIncInput] = useState('');
  const [excInput, setExcInput] = useState('');
  const [emoji, setEmoji] = useState<string | undefined>(
    existing ? (existing.emoji ?? '') : undefined
  );
  const [color, setColor] = useState<TagColor>(existing?.color ?? 'blue');
  const [preview, setPreview] = useState<WorkspacePreview | undefined>(existing?.preview);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    nameRef.current?.focus();
  }, []);

  const options = useTagOptions(transport);

  useEffect(() => {
    let alive = true;
    transport.send('workspaces.preview', { include, exclude }).then(
      (res) => {
        if (alive) setPreview(res);
      },
      () => undefined
    );
    return () => {
      alive = false;
    };
  }, [exclude, include, transport]);

  const addInclude = (tag: string) => {
    const clean = tag.trim().replace(/^#+/, '');
    if (!clean) return;
    setInclude((prev) => [...new Set([...prev, clean])]);
    setIncInput('');
  };

  const addExclude = (tag: string) => {
    const clean = tag.trim().replace(/^#+/, '');
    if (!clean) return;
    setExclude((prev) => [...new Set([...prev, clean])]);
    setExcInput('');
  };

  const save = async () => {
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    if (trimmed.length > 100) {
      setError('Workspace name must be at most 100 characters.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const nextInc = incInput.trim()
        ? [...new Set([...include, incInput.trim().replace(/^#+/, '')])]
        : include;
      const nextExc = excInput.trim()
        ? [...new Set([...exclude, excInput.trim().replace(/^#+/, '')])]
        : exclude;
      await transport.send('workspaces.save', {
        ...(existing ? { id: existing.id } : {}),
        name: trimmed,
        color,
        include: nextInc,
        exclude: nextExc,
        emoji: shownEmoji(trimmed, emoji),
      });
      onDone(existing ? `Saved ${trimmed}.` : `Created ${trimmed}.`);
    } catch {
      setError('Could not save that workspace.');
    } finally {
      setBusy(false);
    }
  };

  const previewCount = preview
    ? `${preview.matched.length}${preview.truncated ? '+' : ''} ${
        preview.matched.length === 1 && !preview.truncated ? 'page' : 'pages'
      }`
    : '';

  return (
    <Screen title={existing ? `Edit ${existing.name}` : 'New workspace'} onBack={onBack}>
      <form
        className="ws-form"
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

        <label className="ws-label">
          Name
          <div className="field" data-part="field">
            <input
              ref={nameRef}
              type="text"
              aria-label="Name"
              placeholder="Launch week"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (error) setError('');
              }}
              required
            />
          </div>
        </label>

        <div className="ws-label">
          <span>Show pages with any of these tags</span>
          {include.length > 0 ? (
            <div className="ws-chips">
              {include.map((t) => (
                <Tag
                  key={t}
                  name={t}
                  onRemove={() => setInclude((prev) => prev.filter((x) => x !== t))}
                />
              ))}
            </div>
          ) : null}
          <TagSuggest
            kind="draft"
            tags={options}
            value={incInput}
            onChange={setIncInput}
            onTake={addInclude}
            used={include}
            ariaLabel="Include tags"
            placeholder="Add tag…"
          />
        </div>

        <div className="ws-label">
          <span>But leave out pages with</span>
          {exclude.length > 0 ? (
            <div className="ws-chips">
              {exclude.map((t) => (
                <Tag
                  key={t}
                  name={t}
                  negated
                  onRemove={() => setExclude((prev) => prev.filter((x) => x !== t))}
                />
              ))}
            </div>
          ) : null}
          <TagSuggest
            kind="draft"
            tags={options}
            value={excInput}
            onChange={setExcInput}
            onTake={addExclude}
            used={exclude}
            ariaLabel="Leave out tags"
            placeholder="Leave out…"
          />
        </div>

        {preview ? (
          <output className="ws-preview small">
            <strong>{previewCount}</strong>
            {preview.conflicts.length > 0 ? (
              <span className="ws-warn">
                {' '}
                · Leave out wins over include for {preview.conflicts.map((c) => `#${c}`).join(', ')}
                .
              </span>
            ) : null}
            {preview.emptyExcludes.length > 0 ? (
              <span className="ws-warn">
                {' '}
                · No tag named {preview.emptyExcludes.map((c) => `#${c}`).join(', ')}.
              </span>
            ) : null}
          </output>
        ) : null}

        <EmojiPicker name={name.trim()} color={color} value={emoji} onChange={setEmoji} />

        <div>
          <p className="small soft">Color</p>
          <fieldset className="swatches" aria-label="Color">
            {TAG_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                className={`sw c-${c}`}
                aria-label={c}
                aria-pressed={color === c}
                onClick={() => setColor(c)}
              />
            ))}
          </fieldset>
        </div>

        <div className="ws-actions">
          <Button type="submit" variant="go" disabled={busy || !name.trim()}>
            Save
          </Button>
          <Button onClick={onBack}>Cancel</Button>
        </div>
      </form>
    </Screen>
  );
}
