import { useState } from 'react';
import { TAG_COLORS, type TagColor } from '../../../domain/db';
import type { TabListItem } from '../../../domain/tabs/list';
import { Button } from '../parts';
import { Screen } from '../Screen';

interface NameTargetScreenProps {
  mode: 'group' | 'space';
  initialName?: string;
  targets: readonly TabListItem[];
  onBack: () => void;
  onSubmit: (name: string, color: TagColor) => Promise<void>;
}

/**
 * Name screen for creating a Chrome tab group or a workspace from selected pages (`tags-sl0g`).
 * Enter finishes; shows color swatches for tab groups.
 */
export function NameTargetScreen({
  mode,
  initialName = '',
  targets,
  onBack,
  onSubmit,
}: NameTargetScreenProps) {
  const [name, setName] = useState(initialName);
  const [color, setColor] = useState<TagColor>('blue');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const isGroup = mode === 'group';
  const noOpenTabs = isGroup && targets.length === 0;
  const title = isGroup ? 'Group tabs' : 'New workspace';
  const about = isGroup
    ? 'They become one Chrome tab group in this window. Pinned tabs stay where they are.'
    : 'A workspace is everything with a tag. These tabs get that tag, and you can open them all together later.';

  const submit = async () => {
    const trimmed = name.trim();
    if (!trimmed || busy || noOpenTabs) return;
    setBusy(true);
    setError('');
    try {
      await onSubmit(trimmed, color);
    } catch {
      setError(isGroup ? 'Could not group those tabs.' : 'Could not create workspace.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen title={title} onBack={onBack}>
      <form
        className="tabs-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <p className="soft">{about}</p>
        {noOpenTabs ? (
          <p className="small" role="alert">
            No open tabs selected to group.
          </p>
        ) : null}
        {error ? (
          <p className="small" role="alert">
            {error}
          </p>
        ) : null}
        <div className="field" data-part="field">
          <input
            type="text"
            aria-label={isGroup ? 'Group name' : 'Workspace name'}
            placeholder={isGroup ? 'Group name' : 'Workspace name'}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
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
        <p className="soft small">
          With {targets.length} {targets.length === 1 ? 'tab' : 'tabs'}
        </p>
        <div className="tabs-form-row">
          <Button type="submit" variant="go" disabled={busy || noOpenTabs || !name.trim()}>
            {isGroup ? 'Make group' : 'Make workspace'}
          </Button>
          <Button onClick={onBack}>Cancel</Button>
        </div>
      </form>
    </Screen>
  );
}
