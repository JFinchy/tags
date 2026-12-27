import { useEffect, useRef, useState } from 'react';
import type { TagPreview, TagRow } from '../../../background/messages.tags';
import type { PaletteTransport } from '../../runtime-client';
import { Button } from '../parts';
import { Screen } from '../Screen';

interface TagChangePanelProps {
  transport: PaletteTransport;
  mode: 'rename' | 'delete';
  tag: TagRow;
  onBack: () => void;
  onDone: (summary: string) => void;
}

/**
 * Preview-before-apply screen for renaming/merging or deleting a tag (`tags-p7xl`).
 * Shows exact counts of tags, pages, merges, affected workspaces, site rules, and learned habits.
 */
export function TagChangePanel({ transport, mode, tag, onBack, onDone }: TagChangePanelProps) {
  const [to, setTo] = useState(tag.name);
  const [scope, setScope] = useState<'only' | 'all'>('only');
  const [preview, setPreview] = useState<TagPreview | undefined>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const selectRef = useRef<HTMLSelectElement>(null);

  useEffect(() => {
    if (mode === 'rename') inputRef.current?.focus();
    else selectRef.current?.focus();
  }, [mode]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onBack();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onBack]);

  const unchanged = mode === 'rename' && to.trim() === tag.name;

  const runPreview = async () => {
    if (busy || (mode === 'rename' && (!to.trim() || unchanged))) return;
    setBusy(true);
    setError('');
    setPreview(undefined);
    try {
      const res = await transport.send(
        'tags.preview',
        mode === 'rename'
          ? { op: 'rename', name: tag.name, to: to.trim() }
          : { op: 'delete', name: tag.name, scope }
      );
      if (res.error) setError(res.error);
      else setPreview(res.preview);
    } catch {
      setError('Could not preview that change.');
    } finally {
      setBusy(false);
    }
  };

  const apply = async () => {
    if (busy || !preview) return;
    setBusy(true);
    setError('');
    try {
      const res = await transport.send(
        'tags.apply',
        mode === 'rename'
          ? { op: 'rename', name: tag.name, to: to.trim() }
          : { op: 'delete', name: tag.name, scope }
      );
      if (!res.done) {
        setError(res.summary);
        return;
      }
      onDone(res.summary);
    } catch {
      setError('Could not apply that change.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen
      title={mode === 'rename' ? `Rename #${tag.name}` : `Delete #${tag.name}`}
      onBack={onBack}
    >
      <div className="tags-form">
        {error ? (
          <p className="small bad" role="alert">
            {error}
          </p>
        ) : null}

        {mode === 'rename' ? (
          <label className="tags-field-label">
            New name
            <div className="field" data-part="field">
              <input
                ref={inputRef}
                type="text"
                aria-label="New name"
                value={to}
                onChange={(e) => {
                  setTo(e.target.value);
                  setPreview(undefined);
                }}
              />
            </div>
          </label>
        ) : (
          <label className="tags-field-label">
            What to delete
            <select
              ref={selectRef}
              aria-label="What to delete"
              value={scope}
              onChange={(e) => {
                setScope(e.target.value as 'only' | 'all');
                setPreview(undefined);
              }}
            >
              <option value="only">Only this tag</option>
              <option value="all">This tag and everything under it</option>
            </select>
          </label>
        )}

        {preview ? (
          <output className="tags-preview" data-testid="tag-preview">
            <p>
              Changes {preview.tags} {preview.tags === 1 ? 'tag' : 'tags'} on {preview.pages}{' '}
              {preview.pages === 1 ? 'page' : 'pages'}.
            </p>
            {preview.merges > 0 ? (
              <p className="small tags-warn">
                Merges {preview.merges} {preview.merges === 1 ? 'tag' : 'tags'} into an existing
                tag.
              </p>
            ) : null}
            {preview.affected.length > 0 ? (
              <p className="small soft">
                Workspaces updated:{' '}
                {preview.affected
                  .map(
                    (w) =>
                      `${w.name} (${[w.includes ? 'include' : '', w.excludes ? 'leave out' : '']
                        .filter(Boolean)
                        .join(', ')})`
                  )
                  .join(', ')}
                .
              </p>
            ) : null}
            {preview.rules > 0 ? (
              <p className="small soft">Site rules updated: {preview.rules}.</p>
            ) : null}
            {preview.learned > 0 ? (
              <p className="small soft">Learned habits updated: {preview.learned}.</p>
            ) : null}
          </output>
        ) : null}

        <div className="tags-row-actions">
          {!preview ? (
            <Button
              variant="go"
              disabled={busy || unchanged || (mode === 'rename' && !to.trim())}
              onClick={() => void runPreview()}
            >
              Preview
            </Button>
          ) : (
            <Button
              variant={mode === 'delete' ? 'bad' : 'go'}
              disabled={busy}
              onClick={() => void apply()}
            >
              {mode === 'delete' ? 'Delete' : 'Rename'}
            </Button>
          )}
          <Button onClick={onBack}>Cancel</Button>
        </div>
      </div>
    </Screen>
  );
}
