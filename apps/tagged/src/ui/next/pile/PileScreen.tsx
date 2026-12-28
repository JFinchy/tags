import { useEffect, useRef, useState } from 'react';
import type { PileAs } from '../../../background/messages.pile';
import type { PileLink } from '../../../domain/pile/pile';
import type { PaletteTransport } from '../../runtime-client';
import { Button, pressOnce, Small } from '../parts';
import { TagSuggest } from '../parts/TagSuggest';
import { Line, many, Screen } from '../Screen';
import { tagNamesFromInput } from '../tabs/helpers';
import { useTagOptions } from '../tag-source';
import { FAILED } from '../use-rpc';
import './pile.css';

/** So many rows are drawn; the rest is counted. */
const SHOWN = 100;

/** A pile of links from any text: save, open, make a workspace, or copy a clean list (`tags-teus`). */
export function PileScreen({
  transport,
  text: pasted,
  onBack,
  onDone,
  onSaid,
}: {
  transport: PaletteTransport;
  text: string;
  onBack: () => void;
  onDone: (summary: string, step?: string) => void;
  /** Said while the screen stays open. */
  onSaid: (text: string, step?: string) => void;
}) {
  const [text, setText] = useState(pasted);
  const [found, setFound] = useState<{ of: string; links: PileLink[]; private: number }>();
  const [tags, setTags] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const options = useTagOptions(transport);

  useEffect(() => {
    let alive = true;
    transport.send('pile.look', { text }).then(
      (r) => {
        if (alive) setFound({ of: text, ...r });
      },
      () => {
        if (alive) setProblem(FAILED);
      }
    );
    return () => {
      alive = false;
    };
  }, [transport, text]);

  const links = found?.links ?? [];
  const have = links.filter((l) => l.have).length;
  const names = tagNamesFromInput(tags);

  const act = async (as: PileAs | 'copy') => {
    if (busy) return;
    setProblem('');
    // Pressed before the last keystroke was answered: asked again, never acted on the old text.
    const now =
      found?.of === text
        ? found
        : await transport.send('pile.look', { text }).catch(() => undefined);
    if (!now) return setProblem(FAILED);
    if (now.links.length === 0) return setProblem('Paste something with links first.');
    if (as === 'copy') {
      try {
        await navigator.clipboard.writeText(now.links.map((l) => l.url).join('\n'));
        onSaid(`Copied ${many(now.links.length, 'link')}`);
      } catch {
        setProblem('Could not copy.');
      }
      return;
    }
    if (as === 'space' && names.length === 0) {
      setProblem('Type a tag first. It becomes the name of the workspace.');
      box.current?.querySelector('input')?.focus();
      return;
    }
    setBusy(true);
    try {
      const { summary, step, rest } = await transport.send('pile.do', { text, as, tags: names });
      if (step === undefined) setProblem(summary);
      else if (rest === undefined) onDone(summary, step);
      else {
        setText(rest);
        onSaid(summary, step);
      }
    } catch {
      setProblem(FAILED);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen title="Paste a pile of links" onBack={onBack}>
      <div className="form pile">
        <textarea
          data-part="input"
          rows={4}
          aria-label="Text with links"
          placeholder="Paste anything with links in it"
          value={text}
          onChange={(e) => {
            setProblem('');
            setText(e.target.value);
          }}
        />
        <div>
          {links.length > 0 ? (
            <>
              <p>
                <b>{many(links.length, 'link')}</b>
                {have > 0 ? `, ${have} you already have` : ''}
              </p>
              {links.slice(0, SHOWN).map((l) => (
                <Line
                  key={l.url}
                  title={l.title}
                  detail={`${l.site}${l.have ? `, already ${l.have}` : ''}`}
                  site={l.site}
                  url={l.url}
                />
              ))}
              {links.length > SHOWN ? <Small>and {links.length - SHOWN} more</Small> : null}
            </>
          ) : found ? (
            <p className="soft">
              {text.trim()
                ? 'No web addresses in that text.'
                : 'Paste a message, an email or a list. Only the links are kept.'}
            </p>
          ) : null}
          {found && found.private > 0 ? (
            <Small>
              {many(found.private, 'private link')} left out: private pages are never saved or
              opened from here.
            </Small>
          ) : null}
        </div>
        <div className="pile-tags" ref={box}>
          <span>Tags for all of them</span>
          <TagSuggest
            kind="list"
            value={tags}
            onChange={setTags}
            tags={options}
            ariaLabel="Tags for all of them"
            placeholder="lisbon, trip"
          />
        </div>
        {problem ? <p role="alert">{problem}</p> : null}
        <div className="line">
          <Button variant="go" disabled={busy} {...pressOnce(() => void act('save'))}>
            Save them
          </Button>
          <Button disabled={busy} {...pressOnce(() => void act('open'))}>
            Open them
          </Button>
          <Button disabled={busy} {...pressOnce(() => void act('space'))}>
            Make a workspace
          </Button>
          <Button onClick={() => void act('copy')}>Copy a clean list</Button>
        </div>
        <p className="soft small">
          NotebookLM takes a pasted list of links as sources. Sending them there directly comes
          later.
        </p>
      </div>
    </Screen>
  );
}
