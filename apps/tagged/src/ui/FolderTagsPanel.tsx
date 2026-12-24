/**
 * "Turn folder names into tags": setup step 2, and its Undo in Settings > Data. The worker does
 * every write; `folder-tags-driver` asks for one batch at a time and outlives this panel, so
 * moving to another step or view does not stop a run.
 */
import { useEffect, useRef, useState } from 'react';
import { pathTag } from '../domain/import/plan';
import { type FolderJob, type FolderRow, useFolderRun } from './folder-tags-driver';
import type { PaletteTransport } from './runtime-client';

/** Rows drawn before "Show all": thousands of inputs make the page slow. */
export const ROWS_SHOWN = 200;

const fmt = (n: number) => n.toLocaleString('en-US');
const count = (n: number, one: string) => `${fmt(n)} ${n === 1 ? one : `${one}s`}`;

/** What a run has done. Unfinished work is never worded as done. */
export function describeJob(s: FolderJob): string {
  if (s.status === 'undoing') return 'Undo not finished.';
  const c = s.counts;
  const full = c.full ? ` ${count(c.full, 'page')} already had 20 tags, the most.` : '';
  const done = `${count(c.added, 'tag')} added to ${count(c.tagged, 'page')}.${full}`;
  return s.status === 'done'
    ? done
    : `Not finished: ${fmt(s.done)} of ${fmt(s.total)} pages. So far, ${done}`;
}

export function describeUndone(c: FolderJob['counts']): string {
  const kept = c.kept
    ? ` ${count(c.kept, 'page')} left as ${c.kept === 1 ? 'it is' : 'they are'}, because ${c.kept === 1 ? 'it was' : 'they were'} used or changed since.`
    : '';
  const left = c.left
    ? ` ${count(c.left, 'page')} of sites that are now private ${c.left === 1 ? 'was' : 'were'} not touched.`
    : '';
  return `Undone: tags taken back from ${count(c.removed, 'page')}.${kept}${left}`;
}

/** Aria-disabled, not disabled: the button keeps keyboard focus while its own work runs. */
export const busyButton = (busy: boolean, className: string) => ({
  className: busy ? `${className} btn-disabled` : className,
  'aria-disabled': busy || undefined,
});

/** The run in one line, shown wherever the panel itself is not on screen. */
export function FolderTagsProgress({
  transport,
  paused = false,
}: {
  transport: PaletteTransport;
  /** The setup also shows a stopped run; elsewhere it would sit there with no way to put it away. */
  paused?: boolean;
}) {
  const [{ job, busy, starting, problem, watching }, driver] = useFolderRun(transport);
  if (watching > 0) return null;
  if (starting) return <output className="text-sm block">Starting to tag pages…</output>;
  if (!job) return null;
  if (job.status === 'done' || (job.status === 'stopped' && !paused)) return null;
  const undoing = job.status === 'undoing';
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="folder-tags-progress">
      {undoing ? (
        <span>Taking folder tags back…</span>
      ) : (
        <>
          <progress
            className="progress w-32"
            aria-label="Tagging pages"
            value={job.done}
            max={job.total}
          />
          <span>
            {job.status === 'stopped' ? 'Tagging stopped' : 'Tagging pages'}: {fmt(job.done)} of{' '}
            {fmt(job.total)}
          </span>
        </>
      )}
      {busy === 'apply' ? (
        <button type="button" className="btn btn-xs" onClick={driver.stop}>
          Stop
        </button>
      ) : null}
      {busy === '' ? (
        <button type="button" className="btn btn-xs" onClick={() => void driver.proceed()}>
          Continue
        </button>
      ) : null}
      {problem ? <span role="alert">{problem}</span> : null}
    </div>
  );
}

export function FolderTagsPanel({
  transport,
  onlyIfUsed = false,
  refresh = 0,
  before,
}: {
  transport: PaletteTransport;
  /** Settings: nothing at all until there is something to show or take back. */
  onlyIfUsed?: boolean;
  /** Changes when the searchable folders change: an open preview is then out of date. */
  refresh?: number;
  /** Runs ahead of a preview: the setup adds the ticked folders to search here. */
  before?: () => Promise<void>;
}) {
  const [run, driver] = useFolderRun(transport);
  const { job, busy, rows } = run;
  const [all, setAll] = useState(false);
  const [looking, setLooking] = useState(false);
  const [looked, setLooked] = useState('');
  const noteRef = useRef<HTMLOutputElement>(null);
  const jobRef = useRef<HTMLDivElement>(null);
  const [focusNote, setFocusNote] = useState(false);
  const off = busy !== '' || looking;

  useEffect(() => driver.watch(), [driver]);
  useEffect(() => {
    if (refresh > 0) driver.setRows(undefined);
  }, [refresh, driver]);

  // The button that had focus is gone once its work is done: move it to the result.
  useEffect(() => {
    if (!focusNote || off) return;
    // A finished run has no note: what it did is in the job's own block.
    (noteRef.current?.textContent ? noteRef : jobRef).current?.focus();
    setFocusNote(false);
  }, [focusNote, off]);

  const preview = async () => {
    if (off) return;
    setLooking(true);
    setLooked('');
    try {
      await before?.();
      const { folders } = await transport.send('folderTags.preview', {});
      setAll(false);
      driver.setRows(folders.map((f) => ({ ...f, on: f.ticked })));
      setLooked(
        folders.length === 0
          ? 'No searchable folders with pages in them yet. Tick folders above first.'
          : `${count(folders.length, 'folder')} found. Choose which become tags.`
      );
    } catch {
      setLooked('Could not read your bookmark folders.');
    } finally {
      setLooking(false);
      setFocusNote(true);
    }
  };

  const apply = () => {
    if (off) return;
    setLooked('');
    const choices = chosen.map((r) => ({ folderId: r.folderId, tag: r.tag }));
    void driver.start(choices).then(() => setFocusNote(true));
  };
  const undo = () => {
    if (off) return;
    setLooked('');
    void driver.undo().then(() => setFocusNote(true));
  };

  const edit = (folderId: string, change: Partial<FolderRow>) =>
    driver.setRows(rows?.map((r) => (r.folderId === folderId ? { ...r, ...change } : r)));

  const note = run.problem || (run.undone ? describeUndone(run.undone) : looked);
  if (onlyIfUsed && !job && !note) return null;

  const chosen = (rows ?? []).filter((r) => r.on && named(r.tag));
  const shared = new Map<string, number>();
  for (const r of chosen) shared.set(named(r.tag), (shared.get(named(r.tag)) ?? 0) + 1);
  const running = job?.status === 'running';
  const unfinished = running || job?.status === 'stopped' || job?.status === 'undoing';
  return (
    <div className="grid gap-2" data-testid="folder-tags">
      <h3 className="font-medium text-sm">Turn folder names into tags</h3>
      {onlyIfUsed ? null : (
        <p className="text-xs opacity-70">
          Optional. Each searchable folder can become a tag on the pages in it. Your bookmarks and
          folders are not changed, and one Undo takes the tags back.
        </p>
      )}
      {onlyIfUsed || running ? null : (
        <div>
          <button type="button" {...busyButton(off, 'btn btn-sm')} onClick={() => void preview()}>
            Show folder tags
          </button>
        </div>
      )}

      {rows && rows.length > 0 ? (
        <>
          {job?.status === 'stopped' ? (
            <p className="text-xs text-warning">
              Adding tags now replaces the stopped run: its other {fmt(job.total - job.done)} pages
              are only tagged if their folders are ticked.
            </p>
          ) : null}
          <p className="text-xs opacity-70">
            Names like New folder or dates, and Chrome's own folders, start unticked.
          </p>
          <ul className="grid gap-1" aria-label="Folders and their tags">
            {(all ? rows : rows.slice(0, ROWS_SHOWN)).map((r) => (
              <li key={r.folderId} className="flex flex-wrap items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="checkbox checkbox-sm"
                  aria-label={`Tag the pages in ${r.folder}`}
                  checked={r.on}
                  disabled={off}
                  onChange={(e) => edit(r.folderId, { on: e.target.checked })}
                />
                <span className="grow basis-48 break-words">
                  <bdi>{r.folder}</bdi>{' '}
                  <span className="opacity-70">· {count(r.pages, 'page')}</span>
                  {r.on && !named(r.tag) ? (
                    <span className="block text-xs text-warning">No tag name: left out.</span>
                  ) : null}
                  {r.on && (shared.get(named(r.tag)) ?? 0) > 1 ? (
                    <span className="block text-xs opacity-70">
                      {shared.get(named(r.tag))} folders share this tag.
                    </span>
                  ) : null}
                </span>
                <label className="input input-sm basis-64">
                  <span className="opacity-60" aria-hidden="true">
                    #
                  </span>
                  <input
                    aria-label={`Tag for ${r.folder}`}
                    dir="auto"
                    value={r.tag}
                    maxLength={200}
                    disabled={off}
                    onChange={(e) => edit(r.folderId, { tag: e.target.value })}
                  />
                </label>
              </li>
            ))}
          </ul>
          {!all && rows.length > ROWS_SHOWN ? (
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setAll(true)}>
              Show all {fmt(rows.length)} folders
            </button>
          ) : null}
          <div>
            <button
              type="button"
              {...busyButton(off || chosen.length === 0, 'btn btn-sm btn-primary')}
              onClick={() => {
                if (chosen.length > 0) apply();
              }}
            >
              Add tags from {count(chosen.length, 'folder')}
            </button>
          </div>
        </>
      ) : null}

      {job ? (
        <div ref={jobRef} tabIndex={-1} className="grid gap-2" data-testid="folder-tags-job">
          {running ? (
            <progress
              className="progress w-full max-w-md"
              aria-label="Tagging pages"
              value={job.done}
              max={job.total}
            />
          ) : null}
          {/* The counts change every batch: only the outcome is read out. */}
          {/* At rest the output below says it, so this copy is not read a second time. */}
          <p className="text-sm" aria-hidden={busy === ''}>
            {busy === 'apply' && running
              ? `Tagged ${fmt(job.done)} of ${fmt(job.total)} pages.`
              : busy === 'undo'
                ? 'Taking folder tags back…'
                : describeJob(job)}
          </p>
          <output className="sr-only">{busy === '' ? describeJob(job) : ''}</output>
          <div className="flex flex-wrap gap-2">
            {running && busy === 'apply' ? (
              <button type="button" className="btn btn-sm" onClick={driver.stop}>
                Stop
              </button>
            ) : null}
            {unfinished && busy === '' ? (
              <button type="button" className="btn btn-sm" onClick={() => void driver.proceed()}>
                Continue
              </button>
            ) : null}
            {busy === 'apply' || job.status === 'undoing' ? null : (
              <button type="button" {...busyButton(off, 'btn btn-sm')} onClick={undo}>
                Undo folder tags
              </button>
            )}
          </div>
        </div>
      ) : null}
      <output ref={noteRef} tabIndex={-1} className="text-sm block" data-testid="folder-tags-note">
        {note}
      </output>
    </div>
  );
}

/** The tag a row would add; '' when the name has nothing left in it. */
const named = (tag: string) => pathTag(tag.split('/')).toLowerCase();
