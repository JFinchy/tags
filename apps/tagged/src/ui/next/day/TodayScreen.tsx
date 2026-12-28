import { useRef, useState } from 'react';
import type { PaletteTransport } from '../../runtime-client';
import { Button } from '../parts';
import { SaidBar, Screen, Waiting } from '../Screen';
import { useLoad, useRun } from '../use-rpc';
import { relink } from './relink';
import './day.css';

/** The pages used today as text to change and copy (`tags-73st`). It goes nowhere else. */
export function TodayScreen({
  transport,
  onBack,
}: {
  transport: PaletteTransport;
  onBack: () => void;
}) {
  const { value, failed, load } = useLoad(transport, 'day.today');
  const [typed, setTyped] = useState<string>();
  const [links, setLinks] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const state = useRun();
  const text = typed ?? value?.text ?? '';

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      return 'Copied your day.';
    } catch {
      // Chrome can refuse, for one when the website under the dialog may not use the clipboard.
      area.current?.focus();
      area.current?.select();
      return 'Chrome did not let Tagged copy. The text is selected: copy it with the keyboard.';
    }
  };

  return (
    <Screen title="What I did today" onBack={onBack}>
      {value ? (
        <div className="form day">
          <p className="soft">
            Pages you used today, sorted. Change anything, then copy. Mail and private sites are
            left out.
          </p>
          <textarea
            ref={area}
            aria-label="Your day"
            data-part="input"
            rows={13}
            value={text}
            onChange={(e) => setTyped(e.target.value)}
          />
          <label className="pickline">
            <input
              type="checkbox"
              className="cb"
              data-part="checkbox"
              checked={links}
              onChange={(e) => {
                const on = e.target.checked;
                const [from, to] = on
                  ? [value.text, value.withLinks]
                  : [value.withLinks, value.text];
                setLinks(on);
                setTyped(relink(text, from, to));
              }}
            />{' '}
            Include links
          </label>
          <div className="line">
            <Button variant="go" disabled={state.busy} onClick={() => void state.run(copy)}>
              Copy
            </Button>
            <span className="soft small">
              It knows which pages you used, not what you did on them.
            </span>
          </div>
        </div>
      ) : (
        <Waiting failed={failed} load={load} />
      )}
      <SaidBar state={state} />
    </Screen>
  );
}
