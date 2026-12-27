import { useState } from 'react';
import type { TabListItem } from '../../../domain/tabs/list';
import type { PaletteTransport } from '../../runtime-client';
import { Button } from '../parts';
import { Screen } from '../Screen';

interface EditMetaScreenProps {
  transport: PaletteTransport;
  item: TabListItem;
  onBack: () => void;
  onDone: (summary: string) => void;
}

/** Rename (shown only in Tagged) and note editor (`tags-yxb3`). */
export function EditMetaScreen({ transport, item, onBack, onDone }: EditMetaScreenProps) {
  const [name, setName] = useState(item.title);
  const [note, setNote] = useState(item.note ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const save = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await transport.send('tabs.updateMeta', {
        key: item.key,
        url: item.url,
        title: item.title,
        name: name.trim() === '' ? null : name.trim(),
        note: note.trim() === '' ? null : note.trim(),
      });
      onDone(res.summary);
    } catch {
      setError('Could not save changes.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen title="Rename or add a note" onBack={onBack}>
      <form
        className="tabs-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {error ? (
          <p className="small" role="alert">
            {error}
          </p>
        ) : null}
        <p className="soft small">
          Shown only in Tagged. Clearing the name brings back the page’s original title.
        </p>
        <div className="field" data-part="field">
          <input
            type="text"
            aria-label="Name"
            placeholder="Page name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <textarea
          className="tabs-textarea"
          aria-label="Note"
          placeholder="Add a note (searchable and shown in Peek)"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        <div className="tabs-form-row">
          <Button type="submit" variant="go" disabled={busy}>
            Save
          </Button>
          <Button
            onClick={() => {
              setName('');
            }}
          >
            Reset name
          </Button>
          <Button onClick={onBack}>Cancel</Button>
        </div>
      </form>
    </Screen>
  );
}
