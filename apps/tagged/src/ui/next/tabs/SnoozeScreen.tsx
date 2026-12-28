import { useEffect, useState } from 'react';
import type { UntilArg, UntilMessages } from '../../../background/messages.until';
import type { SnoozePreset } from '../../../domain/snooze';
import type { TabListItem } from '../../../domain/tabs/list';
import type { PaletteTransport } from '../../runtime-client';
import { Button, LinkButton } from '../parts';
import { Screen } from '../Screen';
import './snooze.css';

interface SnoozeScreenProps {
  transport: PaletteTransport;
  targets: readonly TabListItem[];
  onBack: () => void;
  onDone: (summary: string) => void;
  /** To the GitHub settings, in the full page. */
  onGithub: () => void;
}

/**
 * Snooze picker (`tags-ydi2`): keys 1–5 choose presets, custom date/time input checks future time.
 * Pinned tabs are left untouched.
 */
export function SnoozeScreen({ transport, targets, onBack, onDone, onGithub }: SnoozeScreenProps) {
  const [presets, setPresets] = useState<SnoozePreset[]>([]);
  const [custom, setCustom] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const movable = targets.filter((t) => t.open && !t.pinned && t.tabId !== undefined);
  const tabIds = movable.map((t) => t.tabId as number);
  const ids = tabIds.join();
  const [waits, setWaits] = useState<UntilMessages['snooze.waits']['result']>();

  useEffect(() => {
    transport.send('snooze.presets', {}).then(
      (res) => setPresets(res.presets ?? []),
      () => undefined
    );
  }, [transport]);

  useEffect(() => {
    if (!ids) return;
    // Refused while presenting: it names workspaces and sites. The times are still there.
    transport.send('snooze.waits', { tabIds: ids.split(',').map(Number) }).then(
      (r) => setWaits(r.choices ? r : undefined),
      () => undefined
    );
  }, [transport, ids]);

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
    await snooze({ wakeAt });
  };

  const snooze = async (when: { wakeAt: number } | { until: UntilArg }) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await transport.send('snooze.create', { tabIds, ...when });
      // Nothing closed: the reason is said here, beside the other choices.
      if (res.result?.status && res.result.status !== 'snoozed') setError(res.summary);
      else onDone(res.summary);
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

  const name = tabIds.length === 1 ? `“${movable[0]?.title}”` : `${tabIds.length} tabs`;
  return (
    <Screen title="Snooze" onBack={onBack}>
      <p className="soft">
        {tabIds.length === 0
          ? 'Pinned tabs stay put. Unpin it first.'
          : tabIds.length === 1
            ? `${name} closes now and comes back by itself.`
            : `${name} close now and come back by themselves.`}
      </p>

      <div className="two">
        {presets.slice(0, 5).map((p, idx) => (
          <button
            key={p.id}
            type="button"
            className="choice"
            data-part="choice"
            disabled={busy || tabIds.length === 0}
            onClick={() => {
              if (p.at !== undefined) void snoozeAt(p.at);
            }}
          >
            <b>{p.label}</b>
            <span className="soft small">{p.detail}</span>
            <kbd className="kbd" data-part="kbd">
              {idx + 1}
            </kbd>
          </button>
        ))}
      </div>

      <form
        className="line"
        onSubmit={(e) => {
          e.preventDefault();
          const parsed = new Date(custom).getTime();
          void snoozeAt(parsed);
        }}
      >
        <input
          type="datetime-local"
          className="text snooze-when"
          data-part="input"
          aria-label="Another time"
          value={custom}
          onChange={(e) => setCustom(e.target.value)}
        />
        <Button type="submit" disabled={busy || tabIds.length === 0}>
          Snooze until then
        </Button>
      </form>

      {error ? (
        <p className="small" role="alert">
          {error}
        </p>
      ) : null}

      {waits && tabIds.length > 0 ? (
        <>
          <h3 className="snooze-until">Or until something happens</h3>
          <div className="two">
            {waits.choices.map((c) => (
              <button
                key={c.label}
                type="button"
                className="choice"
                data-part="choice"
                disabled={busy}
                onClick={() => void snooze({ until: c.until })}
              >
                <b>{c.label}</b>
                <span className="soft small">{c.detail}</span>
              </button>
            ))}
          </div>
          {waits.github ? null : (
            <p className="soft small">
              With <LinkButton onClick={onGithub}>GitHub connected</LinkButton>, also when a pull
              request is merged.
            </p>
          )}
          <p className="soft small">
            If it never happens, the page comes back in 2 weeks anyway, so nothing gets lost.
          </p>
        </>
      ) : null}
    </Screen>
  );
}
