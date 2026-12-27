import { useEffect, useState } from 'react';
import type { PasteCounts } from '../../../background/messages.reading';
import type { PaletteTransport } from '../../runtime-client';
import { Button } from '../parts';
import { Screen } from '../Screen';

export interface AddLinksScreenProps {
  transport: PaletteTransport;
  onBack: () => void;
  onDone: (summary: string) => void;
}

/** Paste a list of links into To read (`tags-hnf9`, `reading.addLinks`). */
export function AddLinksScreen({ transport, onBack, onDone }: AddLinksScreenProps) {
  const [text, setText] = useState('');
  const [counts, setCounts] = useState<PasteCounts | undefined>();
  const [autoTag, setAutoTag] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    transport.send('reading.list', {}).then(
      (res) => {
        if (res?.prefs && 'autoTag' in res.prefs) {
          setAutoTag(Boolean((res.prefs as { autoTag?: boolean }).autoTag));
        }
      },
      () => undefined
    );
  }, [transport]);

  useEffect(() => {
    if (!text.trim()) {
      setCounts(undefined);
      return;
    }
    let alive = true;
    transport.send('reading.addLinks', { text, preview: true }).then(
      (res) => {
        if (alive) setCounts(res.counts);
      },
      () => undefined
    );
    return () => {
      alive = false;
    };
  }, [transport, text]);

  const submit = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await transport.send('reading.addLinks', { text });
      if (res.rest) {
        setText(res.rest);
        setError(res.summary);
      } else {
        onDone(res.summary || 'Added to To read.');
      }
    } catch {
      setError('Could not add those links. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const toggleAutoTag = async (next: boolean) => {
    setAutoTag(next);
    await transport.send('reading.prefs', { autoTag: next } as never).catch(() => undefined);
  };

  return (
    <Screen title="Add links to To read" onBack={onBack}>
      <div className="tabs-form">
        <p className="soft">Paste links, an email, or a message. Only web links are kept.</p>
        <textarea
          className="tabs-textarea"
          aria-label="Links to add"
          placeholder="https://example.com/article"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        {counts ? (
          <p className="soft small">
            {counts.fresh} new
            {counts.already > 0 ? ` · ${counts.already} already there` : ''}
            {counts.repeated > 0 ? ` · ${counts.repeated} repeated` : ''}
            {counts.private > 0 ? ` · ${counts.private} private` : ''}
            {counts.over > 0 ? ` · ${counts.over} over limit` : ''}
          </p>
        ) : null}
        <label className="tabs-form-row small">
          <input
            type="checkbox"
            className="cb"
            checked={autoTag}
            onChange={(e) => void toggleAutoTag(e.target.checked)}
          />
          <span>Add tags by themselves when they clearly match</span>
        </label>
        {error ? (
          <p className="small" role="alert">
            {error}
          </p>
        ) : null}
        <div className="tabs-form-row">
          <Button
            variant="go"
            disabled={busy || !text.trim() || counts?.fresh === 0}
            onClick={() => void submit()}
          >
            {busy ? 'Adding…' : counts ? `Add ${counts.fresh} to To read` : 'Add links'}
          </Button>
          <Button onClick={onBack}>Cancel</Button>
        </div>
      </div>
    </Screen>
  );
}
