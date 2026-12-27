/** Settings > Data: "Import from another extension" (M5-1). Every write happens in the worker. */
import { useEffect, useRef, useState } from 'react';
import type { MessageMap } from '../background/messages';
import {
  FORMAT_NAMES,
  IMPORT_FORMATS,
  type ImportFormat,
  MAX_IMPORT_BYTES,
  PARSE_ERROR_TEXT,
} from '../domain/import/formats';
import type { PaletteTransport } from './runtime-client';

type Preview = Extract<MessageMap['importers.preview']['result'], { ok: true }>;
type State = NonNullable<MessageMap['importers.status']['result']['state']>;

const fmt = (n: number) => n.toLocaleString('en-US');
const pages = (n: number) => `${fmt(n)} ${n === 1 ? 'page' : 'pages'}`;

/** UTF-8, or UTF-16 with its byte-order mark. Anything else is refused rather than garbled. */
export function decodeImportFile(bytes: Uint8Array): string | undefined {
  const bom = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : undefined;
  const be = bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : undefined;
  try {
    const text = new TextDecoder(bom ?? be ?? 'utf-8', { fatal: true }).decode(bytes);
    return text.includes('\0') ? undefined : text;
  } catch {
    return undefined;
  }
}

export const SKIP_TEXT: Record<keyof Preview['skipped'], string> = {
  browser: 'browser pages (chrome://, about:, extensions)',
  file: 'files on this computer (file:)',
  javascript: 'javascript: links',
  data: 'data: links',
  other: 'other kinds of link',
  invalid: 'lines that are not a web address',
  private: 'private sites and incognito tabs',
  tooLong: 'addresses that are too long',
  overLimit: 'over the 20,000 link limit',
  repeated: 'repeated in the file',
  unreadable: 'collections, lists or folders that could not be read',
};

function PreviewSummary({ preview }: { preview: Preview }) {
  const skipped = (Object.keys(SKIP_TEXT) as Array<keyof Preview['skipped']>).filter(
    (k) => preview.skipped[k] > 0
  );
  return (
    <div className="text-sm grid gap-1" data-testid="importers-preview">
      <p>
        Read as {FORMAT_NAMES[preview.format]}: {fmt(preview.newPages)} new,{' '}
        {fmt(preview.alreadySaved)} already saved ({fmt(preview.toUpdate)} to get tags or a
        bookmark), {fmt(preview.newTags)} tags to create
        {preview.newWorkspaces ? `, ${fmt(preview.newWorkspaces)} workspaces to create` : ''}.
      </p>
      {preview.tagNames.length > 0 ? (
        <p className="opacity-70 break-words">
          Tags: {preview.tagNames.map((n) => `#${n}`).join(' ')}
          {preview.newTags > preview.tagNames.length ? ' …' : ''}
        </p>
      ) : null}
      {preview.sample.length > 0 ? (
        <ul className="list-disc ml-5 opacity-70">
          {preview.sample.map((title, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list of at most five titles
            <li key={i} className="truncate">
              {title}
            </li>
          ))}
        </ul>
      ) : null}
      {skipped.length > 0 ? (
        <ul className="ml-5 list-disc">
          {skipped.map((k) => (
            <li key={k}>
              Skipped {fmt(preview.skipped[k])}: {SKIP_TEXT[k]}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function progressText(s: State): string {
  const c = s.counts;
  const parts = [
    `${fmt(c.added)} new`,
    `${fmt(c.updated)} updated`,
    c.unchanged ? `${fmt(c.unchanged)} unchanged` : '',
    c.private ? `${fmt(c.private)} skipped as private` : '',
    c.failed ? `${fmt(c.failed)} failed (import the same file again to retry)` : '',
  ].filter(Boolean);
  return `${fmt(s.done)} of ${fmt(s.total)}: ${parts.join(', ')}.`;
}

export function undoneText(c: State['counts']): string {
  const why = c.kept === 1 ? 'it was' : 'they were';
  const kept = c.kept
    ? `, ${fmt(c.kept)} kept because ${why} changed or merged since the import`
    : '';
  const one = c.left === 1;
  const left = c.left
    ? ` ${pages(c.left)} of ${one ? 'a site that is' : 'sites that are'} now private ${one ? 'was left as it is' : 'were left as they are'}.`
    : '';
  return `Import undone: ${pages(c.removed)} removed${kept}.${left}`;
}

/** What is true after a message to the worker failed. */
export const FAILED = {
  preview: 'That could not be read, so nothing was changed.',
  import: 'That did not work. What was imported stays; you can resume or undo it.',
  undo: 'Undo did not finish. Part of the import may already be taken back; run Undo again to finish it.',
};

export function ImportersCard({
  transport,
  hideTitle = false,
}: {
  transport: PaletteTransport;
  /** The setup step has its own heading. */
  hideTitle?: boolean;
}) {
  const [pasted, setPasted] = useState('');
  const [file, setFile] = useState<{ name: string; text: string }>();
  const [format, setFormat] = useState<ImportFormat | 'auto'>('auto');
  const [mapping, setMapping] = useState<'tag' | 'workspace'>('tag');
  const [preview, setPreview] = useState<Preview>();
  const [job, setJob] = useState<State | null>(null);
  const [busy, setBusy] = useState<'' | 'preview' | 'import' | 'undo'>('');
  const [note, setNote] = useState('');
  /** The button that had focus is off or gone once its work is done: move it to the result. */
  const [focus, setFocus] = useState<'preview' | 'job' | 'note'>();
  const previewRef = useRef<HTMLDivElement>(null);
  const jobRef = useRef<HTMLDivElement>(null);
  const noteRef = useRef<HTMLOutputElement>(null);
  const alive = useRef(true);
  const stop = useRef(false);

  useEffect(() => {
    alive.current = true;
    transport
      .send('importers.status', {})
      .then((r) => alive.current && setJob(r.state))
      .catch(() => undefined);
    return () => {
      alive.current = false;
    };
  }, [transport]);

  useEffect(() => {
    if (!focus || busy !== '') return;
    ({ preview: previewRef, job: jobRef, note: noteRef })[focus].current?.focus();
    setFocus(undefined);
  }, [focus, busy]);

  const request = () => ({
    text: file?.text ?? pasted,
    mapping,
    ...(format === 'auto' ? {} : { format }),
  });

  /** Runs `work` with the buttons off; a failure says what is true: the job is where it was. */
  const during = async (kind: 'preview' | 'import' | 'undo', work: () => Promise<void>) => {
    setBusy(kind);
    setNote('');
    try {
      await work();
    } catch {
      if (alive.current) {
        setNote(FAILED[kind]);
        setFocus('note');
        await transport
          .send('importers.status', {})
          .then((r) => setJob(r.state))
          .catch(() => undefined);
      }
    } finally {
      if (alive.current) setBusy('');
    }
  };

  /** One batch per message, so the page stays usable and Stop takes effect between two. */
  const drive = async (id: string) => {
    stop.current = false;
    while (alive.current) {
      const { state } = stop.current
        ? await transport.send('importers.stop', { id })
        : await transport.send('importers.step', { id });
      if (!alive.current) return;
      setJob(state);
      if (state?.status !== 'running') return;
    }
  };

  const doPreview = () =>
    during('preview', async () => {
      if (!file && pasted.length > MAX_IMPORT_BYTES) {
        setNote(PARSE_ERROR_TEXT['too-large']);
        setFocus('note');
        return;
      }
      const out = await transport.send('importers.preview', request());
      if (!alive.current) return;
      if (out.ok) setPreview(out);
      else setNote(out.message);
      setFocus(out.ok ? 'preview' : 'note');
    });

  const doImport = () =>
    during('import', async () => {
      const out = await transport.send('importers.start', request());
      if (!alive.current) return;
      if (!out.ok) {
        setNote(out.message);
        setFocus('note');
        return;
      }
      setPreview(undefined);
      setJob(out.state);
      await drive(out.state.id);
      setFocus('job');
    });

  const doUndo = (id: string) =>
    during('undo', async () => {
      setNote('Undoing…');
      while (alive.current) {
        const out = await transport.send('importers.undo', { id });
        if (!alive.current) return;
        if (out.status === 'undoing') {
          setNote(`Undoing… ${pages(out.counts.removed)} removed so far.`);
          continue;
        }
        setJob(null);
        setFocus('note');
        setNote(
          out.status === 'undone' ? undoneText(out.counts) : 'There is no import to undo any more.'
        );
        return;
      }
    });

  const choose = async (chosen: File | undefined) => {
    if (!chosen) return;
    setPreview(undefined);
    setFile(undefined);
    if (chosen.size > MAX_IMPORT_BYTES) {
      setNote('That file is larger than 20 MB, so it was not read.');
      return;
    }
    const text = decodeImportFile(new Uint8Array(await chosen.arrayBuffer()));
    if (text === undefined) setNote('That file is not UTF-8 or UTF-16 text, so it was not read.');
    else {
      setFile({ name: chosen.name, text });
      setNote('');
    }
  };

  const resume = (id: string) =>
    during('import', async () => {
      await drive(id);
      setFocus('job');
    });

  const running = job?.status === 'running';
  const locked = busy !== '' || running || job?.status === 'undoing';
  const hasInput = file !== undefined || pasted.trim() !== '';

  return (
    <div className="grid gap-2" data-testid="importers-section">
      {hideTitle ? null : <h3 className="font-medium text-sm">Import from another extension</h3>}
      <p className="text-xs opacity-70">
        OneTab, Toby, Session Buddy or Tabox. Paste its export or choose the file. Nothing is
        opened, fetched or closed, and saved pages keep their title, notes and tags.
      </p>
      <textarea
        className="textarea textarea-sm w-full font-mono"
        aria-label="Paste an export"
        rows={4}
        value={pasted}
        disabled={locked || file !== undefined}
        onChange={(e) => {
          setPasted(e.target.value);
          setPreview(undefined);
        }}
      />
      <div className="flex flex-wrap items-center gap-3">
        <label className="btn btn-sm focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-solid">
          Choose a file…
          <input
            type="file"
            accept=".txt,.json,.csv,text/plain,application/json,text/csv"
            className="sr-only"
            disabled={locked}
            onChange={(e) => {
              const chosen = e.target.files?.[0];
              e.target.value = '';
              void choose(chosen);
            }}
          />
        </label>
        {file ? (
          <button
            type="button"
            className="btn btn-xs btn-ghost"
            disabled={locked}
            onClick={() => {
              setFile(undefined);
              setPreview(undefined);
            }}
          >
            Remove {file.name}
          </button>
        ) : null}
        <select
          className="select select-sm w-auto"
          aria-label="Export format"
          value={format}
          disabled={locked}
          onChange={(e) => {
            setFormat(e.target.value as ImportFormat | 'auto');
            setPreview(undefined);
          }}
        >
          <option value="auto">Detect the format</option>
          {IMPORT_FORMATS.map((f) => (
            <option key={f} value={f}>
              {FORMAT_NAMES[f]}
            </option>
          ))}
        </select>
        <select
          className="select select-sm w-auto"
          aria-label="Collections become"
          value={mapping}
          disabled={locked}
          onChange={(e) => {
            setMapping(e.target.value as 'tag' | 'workspace');
            setPreview(undefined);
          }}
        >
          <option value="tag">Collections become tags</option>
          <option value="workspace">Collections become tags and workspaces</option>
        </select>
        <button
          type="button"
          className="btn btn-sm"
          disabled={locked || !hasInput}
          onClick={() => void doPreview()}
        >
          Preview
        </button>
      </div>
      {preview ? (
        <>
          <div ref={previewRef} tabIndex={-1}>
            <PreviewSummary preview={preview} />
          </div>
          {job ? (
            <p className="text-xs opacity-70">
              Undo holds one import. A different file replaces the Undo of the last one; the same
              file again adds to it.
            </p>
          ) : null}
          <button
            type="button"
            className="btn btn-sm btn-primary justify-self-start"
            disabled={locked}
            onClick={() => void doImport()}
          >
            Import
          </button>
        </>
      ) : null}
      {job ? (
        <div ref={jobRef} tabIndex={-1} className="grid gap-1 text-sm" data-testid="importers-job">
          <p aria-live="polite">
            {job.status === 'running' && busy !== 'import' ? 'Unfinished import. ' : ''}
            {job.status === 'undoing' ? 'Unfinished Undo. ' : ''}
            {FORMAT_NAMES[job.format]} {progressText(job)}
          </p>
          {running ? (
            <progress className="progress w-full" value={job.done} max={job.total || 1} />
          ) : null}
          <div className="flex flex-wrap gap-2">
            {running && busy === 'import' ? (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  stop.current = true;
                }}
              >
                Stop
              </button>
            ) : null}
            {running && busy === '' ? (
              <button type="button" className="btn btn-sm" onClick={() => void resume(job.id)}>
                Resume
              </button>
            ) : null}
            {busy === '' ? (
              <button type="button" className="btn btn-sm" onClick={() => void doUndo(job.id)}>
                {job.status === 'undoing' ? 'Finish Undo' : 'Undo this import'}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
      <output
        ref={noteRef}
        tabIndex={-1}
        aria-live="polite"
        data-testid="importers-note"
        className="text-sm block"
      >
        {note}
      </output>
    </div>
  );
}
