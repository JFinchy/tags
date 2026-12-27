import { useEffect, useState } from 'react';
import type { SnoozePreset } from '../../../domain/snooze';
import type { TabListItem } from '../../../domain/tabs/list';
import type { PaletteTransport } from '../../runtime-client';
import { Button } from '../parts';
import { Screen } from '../Screen';

interface SnoozeScreenProps {
  transport: PaletteTransport;
  targets: readonly TabListItem[];
  onBack: () => void;
  onDone: (summary: string) => void;
}

/**
 * Snooze picker (`tags-ydi2`): keys 1–5 choose presets, custom date/time input checks future time.
 * Pinned tabs are left untouched.
 */
export function SnoozeScreen({ transport, targets, onBack, onDone }: SnoozeScreenProps) {
  const [presets, setPresets] = useState<SnoozePreset[]>([]);
  const [custom, setCustom] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const tabIds = targets
    .filter((t) => t.open && !t.pinned && t.tabId !== undefined)
    .map((t) => t.tabId as number);

  useEffect(() => {
    transport.send('snooze.presets', {}).then(
      (res) => setPresets(res.presets ?? []),
      () => undefined
    );
  }, [transport]);

  const snoozeAt = async (wakeAt: number) => {
    if (busy) return;
    if (tabIds.length === 0) {
      setError('Pinned tabs stay put. Unpin it first.');
      return;
    }
    if (!Number.isFinite(wakeAt) || wakeAt <= Date.now()) {
      setError('Pick a time that is still to come.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const res = await transport.send('snooze.create', { tabIds, wakeAt });
      onDone(res.summary);
    } catch {
      setError('Could not snooze those tabs.');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      const num = Number(e.key);
      const preset = presets[num - 1];
      if (num >= 1 && num <= 5 && preset?.at !== undefined) {
        e.preventDefault();
        void snoozeAt(preset.at);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <Screen title="Snooze" onBack={onBack}>
      <div className="tabs-form">
        <p className="soft">
          {tabIds.length === 0
            ? 'Pinned tabs stay put. Unpin it first.'
            : `Close ${tabIds.length === 1 ? 'this tab' : `${tabIds.length} tabs`} and bring ${tabIds.length === 1 ? 'it' : 'them'} back later.`}
        </p>

        <div className="tabs-form">
          {presets.slice(0, 5).map((p, idx) => (
            <button
              key={p.id}
              type="button"
              className="set-item"
              data-part="choice"
              disabled={busy || tabIds.length === 0}
              onClick={() => {
                if (p.at !== undefined) void snoozeAt(p.at);
              }}
            >
              <span>
                <kbd className="kbd" data-part="kbd">
                  {idx + 1}
                </kbd>{' '}
                <b>{p.label}</b>
              </span>
              <span className="soft small">{p.detail}</span>
            </button>
          ))}
        </div>

        <form
          className="tabs-form-row"
          onSubmit={(e) => {
            e.preventDefault();
            const parsed = new Date(custom).getTime();
            void snoozeAt(parsed);
          }}
        >
          <input
            type="datetime-local"
            className="sel"
            data-part="input"
            aria-label="Choose a time"
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
          />
          <Button type="submit" variant="go" disabled={busy || !custom || tabIds.length === 0}>
            Snooze until then
          </Button>
        </form>

        {error ? (
          <p className="small" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </Screen>
  );
}
