/** The runtime messages of the setup. Every one is for Tagged's own full page. */
import { type Counts, countWhatYouHave } from '../domain/onboarding/counts';
import {
  continueFolderTags,
  type FolderChoice,
  type FolderProposal,
  type FolderStartResult,
  type FolderTagDeps,
  type FolderTagState,
  folderTagsStatus,
  previewFolderTags,
  startFolderTags,
  stepFolderTags,
  stopFolderTags,
  undoFolderTags,
} from '../domain/onboarding/folder-tags';
import {
  LAST_STEP,
  readSetup,
  SETUP_STATUSES,
  type SetupPatch,
  type SetupState,
  saveSetup,
} from '../domain/onboarding/setup-state';
import { PALETTE_PRESSED_KEY } from './commands';

type None = Record<string, never>;

export interface OnboardingMessages {
  'setup.counts': { args: None; result: Counts };
  'setup.state': { args: None; result: SetupState };
  'setup.save': { args: SetupPatch; result: SetupState };
  'setup.shortcut': { args: None; result: { shortcut: string; pressedAt: number } };
  'setup.openShortcuts': { args: None; result: { opened: true } };
  'folderTags.preview': { args: None; result: { folders: FolderProposal[] } };
  'folderTags.status': { args: None; result: { state: FolderTagState | null } };
  'folderTags.start': { args: { choices: FolderChoice[] }; result: FolderStartResult };
  'folderTags.step': { args: { id: string }; result: { state: FolderTagState | null } };
  'folderTags.stop': { args: { id: string }; result: { state: FolderTagState | null } };
  'folderTags.continue': { args: { id: string }; result: { state: FolderTagState | null } };
  'folderTags.undo': { args: { id: string }; result: Awaited<ReturnType<typeof undoFolderTags>> };
}

/** Far past any real bookmark tree; a longer list is not from setup. */
const MAX_CHOICES = 100_000;

const isString = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;

export function createOnboardingHandlers<Ctx, Deps extends FolderTagDeps>(wire: {
  bad: () => Error;
  requireFullTab: (ctx: Ctx | undefined) => void;
  ownOrigin: (deps: Deps, ctx: Ctx | undefined) => string | undefined;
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
  const none = (raw: unknown) => fields(raw, []);
  const id = (raw: unknown): string => {
    const value = fields(raw, ['id']).id;
    if (!isString(value, 100) || value.length === 0) throw wire.bad();
    return value;
  };
  const choices = (raw: unknown): FolderChoice[] => {
    const list = fields(raw, ['choices']).choices;
    if (!Array.isArray(list) || list.length > MAX_CHOICES) throw wire.bad();
    return list.map((c) => {
      const { folderId, tag } = fields(c, ['folderId', 'tag']);
      if (!isString(folderId, 100) || !isString(tag, 1_000)) throw wire.bad();
      return { folderId, tag };
    });
  };
  const patch = (raw: unknown): SetupPatch => {
    const { step, status, tidy } = fields(raw, ['step', 'status', 'tidy']);
    const out: SetupPatch = {};
    if (step !== undefined) {
      if (!Number.isInteger(step) || (step as number) < 0 || (step as number) > LAST_STEP) {
        throw wire.bad();
      }
      out.step = step as number;
    }
    if (status !== undefined) {
      if (!(SETUP_STATUSES as readonly unknown[]).includes(status)) throw wire.bad();
      out.status = status as SetupState['status'];
    }
    if (tidy === null) out.tidy = null;
    else if (tidy !== undefined) {
      const { id, summary } = fields(tidy, ['id', 'summary']);
      if (!isString(id, 100) || !isString(summary, 300)) throw wire.bad();
      out.tidy = { id, summary };
    }
    return out;
  };
  const handler =
    <A, R>(args: (raw: unknown) => A, run: (args: A, deps: Deps, ctx?: Ctx) => Promise<R>) =>
    async (raw: unknown, deps: Deps, ctx?: Ctx): Promise<R> => {
      wire.requireFullTab(ctx);
      return run(args(raw), deps, ctx);
    };

  return {
    'setup.counts': handler(none, (_args, deps, ctx) =>
      countWhatYouHave(deps, { ownOrigin: wire.ownOrigin(deps, ctx) })
    ),
    'setup.state': handler(none, (_args, deps) => readSetup(deps.db)),
    'setup.save': handler(patch, (args, deps) => saveSetup(deps.db, args)),
    'setup.shortcut': handler(none, async (_args, deps) => {
      const commands = await deps.api.commands.getAll();
      const pressed = (await deps.api.storage.session.get(PALETTE_PRESSED_KEY))[
        PALETTE_PRESSED_KEY
      ];
      return {
        shortcut: commands.find((c) => c.name === 'open-palette')?.shortcut ?? '',
        pressedAt: typeof pressed === 'number' ? pressed : 0,
      };
    }),
    'setup.openShortcuts': handler(none, async (_args, deps) => {
      // A fixed address: the caller cannot choose what is opened.
      await deps.api.tabs.create({ url: 'chrome://extensions/shortcuts', active: true });
      return { opened: true as const };
    }),
    'folderTags.preview': handler(none, async (_args, deps) => ({
      folders: await previewFolderTags(deps),
    })),
    'folderTags.status': handler(none, async (_args, deps) => ({
      state: await folderTagsStatus(deps),
    })),
    'folderTags.start': handler(choices, (args, deps) => startFolderTags(deps, args)),
    'folderTags.step': handler(id, async (args, deps) => ({
      state: await stepFolderTags(deps, args),
    })),
    'folderTags.stop': handler(id, async (args, deps) => ({
      state: await stopFolderTags(deps, args),
    })),
    'folderTags.continue': handler(id, async (args, deps) => ({
      state: await continueFolderTags(deps, args),
    })),
    'folderTags.undo': handler(id, (args, deps) => undoFolderTags(deps, args)),
  };
}
