import { useEffect, useRef, useState } from 'react';
import {
  FORMAT_NAMES,
  IMPORT_FORMATS,
  type ImportFormat,
  MAX_IMPORT_BYTES,
  PARSE_ERROR_TEXT,
} from '../../../../domain/import/formats';
import {
  decodeImportFile,
  FAILED,
  progressText,
  SKIP_TEXT,
  undoneText,
} from '../../../ImportersCard';
import type { PaletteTransport } from '../../../runtime-client';
import { Button, LinkButton } from '../../parts';
import { many, Part, Pick } from '../../Screen';
import type { Result } from '../kit';
import { useKept } from './kept';

type Preview = Extract<Result<'importers.preview'>, { ok: true }>;
type Job = NonNullable<Result<'importers.status'>['state']>;
type Busy = '' | 'preview' | 'import' | 'undo';

/** Tabs and lists from another extension: look first, then import, with one Undo (`tags-6q0l`). */
export function ImportPart({ transport }: { transport: PaletteTransport }) {
  const [pasted, setPasted] = useKept('paste', '');
  const [file, setFile] = useState<{ name: string; text: string }>();
  const [format, setFormat] = useState<ImportFormat | 'auto'>('auto');
  const [mapping, setMapping] = useState<'tag' | 'workspace'>('tag');
  const [preview, setPreview] = useState<Preview>();
  const [job, setJob] = useState<Job | null>(null);
  const [busy, setBusy] = useState<Busy>('');
  const [note, setNote] = useState('');
  const alive = useRef(true);
  const stop = useRef(false);

  useEffect(() => {
    alive.current = true;
    transport.send('importers.status', {}).then(
      (r) => alive.current && setJob(r.state),
      () => undefined
    );
    return () => {
      alive.current = false; // a run stops between two batches and can be gone on with
    };
  }, [transport]);

  const during = async (kind: Exclude<Busy, ''>, work: () => Promise<void>) => {
    setBusy(kind);
    setNote('');
    try {
      await work();
    } catch {
      if (!alive.current) return;
      setNote(FAILED[kind]);
      await transport.send('importers.status', {}).then(
        (r) => setJob(r.state),
        () => undefined
      );
    } finally {
      if (alive.current) setBusy('');
    }
  };
  const request = () => ({
    text: file?.text ?? pasted,
    mapping,
    ...(format === 'auto' ? {} : { format }),
  });
  const look = () =>
    during('preview', async () => {
      if (!file && pasted.length > MAX_IMPORT_BYTES) return setNote(PARSE_ERROR_TEXT['too-large']);
      const out = await transport.send('importers.preview', request());
      if (out.ok) setPreview(out);
      else setNote(out.message);
    });
  const drive = async (id: string) => {
    stop.current = false;
    while (alive.current) {
      const op = stop.current ? 'importers.stop' : 'importers.step';
      const { state } = await transport.send(op, { id });
      if (!alive.current) return;
      setJob(state);
      if (state?.status !== 'running') return;
    }
  };
  const start = () =>
    during('import', async () => {
      const out = await transport.send('importers.start', request());
      if (!out.ok) return setNote(out.message);
      setPreview(undefined);
      setPasted('');
      setJob(out.state);
      await drive(out.state.id);
    });
  const undo = (id: string) =>
    during('undo', async () => {
      while (alive.current) {
        const out = await transport.send('importers.undo', { id });
        if (out.status === 'undoing') {
          setNote(`Undoing… ${many(out.counts.removed, 'page')} removed so far.`);
          continue;
        }
        setJob(null);
        setNote(out.status === 'undone' ? undoneText(out.counts) : 'There is no import to undo.');
        return;
      }
    });
  const choose = async (picked: File | undefined) => {
    if (!picked) return;
    setPreview(undefined);
    setFile(undefined);
    if (picked.size > MAX_IMPORT_BYTES) return setNote(PARSE_ERROR_TEXT['too-large']);
    const text = decodeImportFile(new Uint8Array(await picked.arrayBuffer()));
    if (text === undefined) return setNote('That file is not text, so it was not read.');
    setNote('');
    setFile({ name: picked.name, text });
  };

  const running = job?.status === 'running';
  const locked = busy !== '' || running || job?.status === 'undoing';
  const skipped = preview
    ? (Object.keys(SKIP_TEXT) as Array<keyof Preview['skipped']>).filter((k) => preview.skipped[k])
    : [];
  return (
    <Part title="Import from another extension">
      <div className="form">
        <p className="soft small">
          OneTab, Toby, Session Buddy, Tabox or a list of links. Nothing is opened, sent anywhere or
          closed, and pages you have keep their title, notes and tags.
        </p>
        <label>
          Paste its export here, or drop the file
          <textarea
            className="text"
            rows={3}
            placeholder="https://example.com | A page"
            value={pasted}
            disabled={locked || file !== undefined}
            onChange={(e) => {
              setPasted(e.target.value);
              setPreview(undefined);
            }}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              const dropped = e.dataTransfer.files[0];
              if (!dropped) return; // dragged text goes in as usual
              e.preventDefault();
              if (!locked) void choose(dropped);
            }}
          />
        </label>
        <input
          type="file"
          accept=".txt,.json,.csv,text/plain,application/json,text/csv"
          aria-label="Choose an export file"
          disabled={locked}
          onChange={(e) => {
            const picked = e.target.files?.[0];
            e.target.value = '';
            void choose(picked);
          }}
        />
        {file ? (
          <p>
            {file.name}{' '}
            <LinkButton
              disabled={locked}
              onClick={() => {
                setFile(undefined);
                setPreview(undefined);
              }}
            >
              Take it out
            </LinkButton>
          </p>
        ) : null}
        <Pick
          label="It comes from"
          value={format}
          choices={[
            ['auto', 'Find out by itself'],
            ...IMPORT_FORMATS.map((f) => [f, FORMAT_NAMES[f]] as const),
          ]}
          disabled={locked}
          onChange={(v) => {
            setFormat(v);
            setPreview(undefined);
          }}
        />
        <Pick
          label="Turn its collections into"
          value={mapping}
          choices={[
            ['tag', 'Tags'],
            ['workspace', 'Tags and workspaces'],
          ]}
          disabled={locked}
          onChange={(v) => {
            setMapping(v);
            setPreview(undefined);
          }}
        />
        <div className="line">
          <Button disabled={locked || !(file || pasted.trim())} onClick={() => void look()}>
            Look first
          </Button>
        </div>
        {preview ? (
          <div data-part="preview">
            <p>
              {FORMAT_NAMES[preview.format]}: {many(preview.newPages, 'new page')},{' '}
              {preview.alreadySaved} you have already, {many(preview.newTags, 'new tag')}
              {preview.newWorkspaces ? `, ${many(preview.newWorkspaces, 'new workspace')}` : ''}.
            </p>
            {preview.tagNames.length ? (
              <p className="soft small">Tags: {preview.tagNames.map((n) => `#${n}`).join(' ')}</p>
            ) : null}
            <p className="soft small">{preview.sample.join(', ')}</p>
            {skipped.map((k) => (
              <p key={k} className="small">
                Left out {preview.skipped[k]}: {SKIP_TEXT[k]}
              </p>
            ))}
            {job ? (
              <p className="small">A different file replaces the Undo of the last one.</p>
            ) : null}
            <Button variant="go" disabled={locked} onClick={() => void start()}>
              Import {many(preview.newPages, 'page')}
            </Button>
          </div>
        ) : null}
        {job ? (
          <div className="form">
            <output>
              {running && busy !== 'import' ? 'Not finished. ' : ''}
              {job.status === 'undoing' ? 'Undo is not finished. ' : ''}
              {FORMAT_NAMES[job.format]} {progressText(job)}
            </output>
            {running ? (
              <progress aria-label="Importing" value={job.done} max={job.total || 1} />
            ) : null}
            <div className="line">
              {running && busy === 'import' ? (
                <Button
                  onClick={() => {
                    stop.current = true;
                  }}
                >
                  Stop
                </Button>
              ) : null}
              {running && !busy ? (
                <Button onClick={() => void during('import', () => drive(job.id))}>Go on</Button>
              ) : null}
              {busy ? null : (
                <Button onClick={() => void undo(job.id)}>
                  {job.status === 'undoing' ? 'Finish Undo' : 'Undo this import'}
                </Button>
              )}
            </div>
          </div>
        ) : null}
        <output>{note}</output>
      </div>
    </Part>
  );
}
