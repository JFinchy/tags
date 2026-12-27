/** The runtime messages of the importers (M5-1). Every one is for Tagged's own full page. */
import { IMPORT_FORMATS, type ImportFormat, MAX_IMPORT_BYTES } from '../domain/import/formats';
import {
  type ImporterDeps,
  type ImportState,
  importStatus,
  type Mapping,
  type Preview,
  type PreviewError,
  type PreviewRequest,
  previewImport,
  type StartResult,
  startImport,
  stepImport,
  stopImport,
  undoImport,
} from '../domain/import/job';
import { markHistoryUndoneById, recordHistorySafe } from './history-wire';

type TextArgs = { text: string; format?: ImportFormat; mapping: Mapping };

export interface ImporterMessages {
  'importers.status': { args: Record<string, never>; result: { state: ImportState | null } };
  'importers.preview': { args: TextArgs; result: Preview | PreviewError };
  'importers.start': { args: TextArgs; result: StartResult };
  'importers.step': { args: { id: string }; result: { state: ImportState | null } };
  'importers.stop': { args: { id: string }; result: { state: ImportState | null } };
  'importers.undo': { args: { id: string }; result: Awaited<ReturnType<typeof undoImport>> };
}

/** An import that has ended, however far it got, is one step. It names no address. */
async function ended(deps: ImporterDeps, state: ImportState | null): Promise<ImportState | null> {
  if (!state || (state.status !== 'done' && state.status !== 'stopped')) return state;
  const count = state.counts.added + state.counts.updated;
  // Asked again about one that was written down already: it may have been undone since.
  if (count === 0 || (await deps.db.history.get(state.id).catch(() => undefined))) return state;
  await recordHistorySafe(deps.db, {
    id: state.id,
    kind: 'import.run',
    label: `Imported ${count} ${count === 1 ? 'page' : 'pages'}`,
    place: 'page',
    at: deps.now(),
    parts: [{ id: 'imp-0', payload: { kind: 'job', job: state.id } }],
  });
  return state;
}

export function createImporterHandlers<Ctx>(wire: {
  bad: () => Error;
  requireFullTab: (ctx: Ctx | undefined) => void;
}) {
  const fields = (raw: unknown, allowed: readonly string[]): Record<string, unknown> => {
    if (
      raw === null ||
      typeof raw !== 'object' ||
      Array.isArray(raw) ||
      Object.keys(raw).some((k) => !allowed.includes(k))
    ) {
      throw wire.bad();
    }
    return raw as Record<string, unknown>;
  };
  const request = (raw: unknown): PreviewRequest => {
    const { text, format, mapping } = fields(raw, ['text', 'format', 'mapping']);
    if (
      typeof text !== 'string' ||
      // The parser holds the real 20 MB limit and says so; this only refuses the absurd.
      text.length > MAX_IMPORT_BYTES + 1 ||
      (format !== undefined && !(IMPORT_FORMATS as readonly unknown[]).includes(format)) ||
      (mapping !== 'tag' && mapping !== 'workspace')
    ) {
      throw wire.bad();
    }
    return { text, mapping, ...(format === undefined ? {} : { format: format as ImportFormat }) };
  };
  const id = (raw: unknown): string => {
    const value = fields(raw, ['id']).id;
    if (typeof value !== 'string' || value.length === 0 || value.length > 100) throw wire.bad();
    return value;
  };
  const handler =
    <A, R>(args: (raw: unknown) => A, run: (args: A, deps: ImporterDeps) => Promise<R>) =>
    async (raw: unknown, deps: ImporterDeps, ctx?: Ctx): Promise<R> => {
      wire.requireFullTab(ctx);
      return run(args(raw), deps);
    };

  return {
    'importers.status': handler(
      (raw) => fields(raw, []),
      async (_args, deps) => ({ state: await importStatus(deps) })
    ),
    'importers.preview': handler(request, (args, deps) => previewImport(deps, args)),
    'importers.start': handler(request, (args, deps) => startImport(deps, args)),
    'importers.step': handler(id, async (args, deps) => ({
      state: await ended(deps, await stepImport(deps, args)),
    })),
    'importers.stop': handler(id, async (args, deps) => ({
      state: await ended(deps, await stopImport(deps, args)),
    })),
    'importers.undo': handler(id, async (args, deps) => {
      const r = await undoImport(deps, args);
      if (r.status === 'undone') {
        await markHistoryUndoneById(deps.db, deps.locks, args, deps.now());
      }
      return r;
    }),
  };
}
