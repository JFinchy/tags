/**
 * The `request.*` messages: "type what you want done" (M4-5). `plan` asks the model (or the rules)
 * once and returns a preview; it changes nothing. `run` resolves the previewed choice again and
 * acts only when the person's token still matches what it would do now.
 */

import type { AiProblem } from '../domain/ai/local';
import { firstAnswer } from '../domain/ai/provider';
import type { AiService } from '../domain/ai/service';
import { bulkClose } from '../domain/bulk';
import { BULK_CONFIRM_ABOVE } from '../domain/bulk/plan';
import type { PaletteCommandId, PaletteCommandItem } from '../domain/commands';
import { confirmTokenValid, issueConfirmToken } from '../domain/confirm-token';
import { sharedGroupIdsOrUnknown } from '../domain/groups/shared';
import {
  type Choice,
  canonicalChoice,
  type Decision,
  decide,
  isForbidden,
  MAX_REQUEST,
  needsModel,
  REQUEST_COMMANDS,
  requestTask,
  unusedWords,
} from '../domain/request/intent';
import {
  type RequestItem,
  type RequestPlace,
  type ResolveDeps,
  type Resolved,
  resolveChoice,
} from '../domain/request/resolve';
import { cyrb53 } from '../domain/snapshots/capture';
import { createSnooze, type SnoozeResult } from '../domain/snooze';
import { stashTabs } from '../domain/stash';
import { keptByRule, summariseSuspend, suspendTabs } from '../domain/suspend';
import { ancestorNames } from '../domain/tags/match';
import { fold } from '../domain/tags/names';
import { isHttpUrl } from '../domain/url-key';
import { openWorkspace } from '../domain/workspaces/open';
import { listWorkspaces } from '../domain/workspaces/store';
import { runMoveSite, summariseBulkClose } from './bulk';

export interface RequestPreview {
  choice: Choice;
  summary: string;
  items: RequestItem[];
  token: string;
}

export type RequestReply =
  | { status: 'preview'; preview: RequestPreview; withoutAi?: boolean; changed?: boolean }
  | {
      status: 'ask';
      question: string;
      options: Array<{ label: string; choice: Choice }>;
      withoutAi?: boolean;
    }
  | {
      status: 'closest';
      message: string;
      /** Normal palette commands to look at. Picking one only searches for it. */
      commands: Array<{ id: PaletteCommandId; title: string }>;
      withoutAi?: boolean;
    }
  | { status: 'refused'; message: string };

export type RequestRunReply =
  | RequestReply
  | { status: 'done'; summary: string; undo?: { id: string }; closeSurface?: boolean }
  /** The command has its own confirmation (above 10 tabs to close). */
  | { status: 'confirm'; summary: string; preview: RequestPreview; commandConfirm: string };

export interface RequestMessages {
  'request.plan': {
    /** The typed text, or the choice picked from a follow-up question. Exactly one. */
    args: { text?: string; choice?: Choice; requestId?: string };
    result: RequestReply;
  };
  'request.run': {
    args: { choice: Choice; token: string; commandConfirm?: string };
    result: RequestRunReply;
  };
}

interface CommandReply {
  summary: string;
  closeSurface?: boolean;
  confirm?: { token: string; prompt: string };
  undo?: { id: string };
}

export interface RequestHandlerHelpers<C, D> {
  bad: () => Error;
  /** The surface that asked sits in a private window. */
  inPrivateWindow: (deps: D, ctx?: C) => Promise<boolean>;
  resolveDeps: (deps: D) => ResolveDeps;
  place: (deps: D, ctx?: C) => Promise<RequestPlace>;
  /** A palette command, run exactly as picking it would. */
  command: (
    id: PaletteCommandId,
    confirm: string | undefined,
    deps: D,
    ctx?: C
  ) => Promise<CommandReply>;
  commands: (deps: D, ctx?: C) => Promise<PaletteCommandItem[]>;
  onReplaced: (deps: D) => (oldId: number, newId: number) => Promise<void>;
  summariseStash: (r: Awaited<ReturnType<typeof stashTabs>>) => string;
  summariseSnooze: (r: SnoozeResult) => string;
}

type Deps = Parameters<typeof openWorkspace>[0] &
  Parameters<typeof createSnooze>[0] &
  Parameters<typeof stashTabs>[3] & { ai?: AiService };

/** Never offered from the box, even as a suggestion. */
const NOT_SUGGESTED =
  /^(mark-site-private|add-site-rule|other-devices|review-pr|copy-chat|do-this|open-device:|open-thread:|open-review:)/;
const PRIVATE_REFUSAL = 'This does not work from a private window.';
const NEVER = 'This box cannot do that. Nothing was changed.';
const MAX_OPTIONS = 5;
const MAX_TAG_NAMES = 100;

export function createRequestHandlers<C, D extends Deps>(helpers: RequestHandlerHelpers<C, D>) {
  const { bad } = helpers;

  function object(raw: unknown, keys: string[]): Record<string, unknown> {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw bad();
    if (Object.keys(raw).some((k) => !keys.includes(k))) throw bad();
    return raw as Record<string, unknown>;
  }
  const text = (v: unknown, max: number): string => {
    if (typeof v !== 'string' || v.length === 0 || v.length > max) throw bad();
    return v;
  };
  const choiceArg = (v: unknown): Choice => {
    const c = canonicalChoice(v);
    if (!c) throw bad();
    return c;
  };

  const preview = (deps: D, found: Resolved): RequestPreview => ({
    choice: found.choice,
    summary: found.summary,
    items: found.items,
    token: issueConfirmToken(cyrb53(found.state), deps.now()),
  });

  /** The normal commands that share the most words with what was typed. */
  async function closest(
    deps: D,
    ctx: C | undefined,
    typed: string,
    message: string
  ): Promise<Extract<RequestReply, { status: 'closest' }>> {
    const words = fold(typed)
      .split(/[^\p{L}\p{N}]+/u)
      .filter((w) => w.length > 2);
    const commands = (await helpers.commands(deps, ctx)).filter((c) => !NOT_SUGGESTED.test(c.id));
    const scored = commands
      .map((c) => {
        const hay = fold([c.title, ...(c.keywords ?? [])].join(' '));
        return { c, score: words.filter((w) => hay.includes(w)).length };
      })
      .filter((s) => s.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 4);
    return {
      status: 'closest',
      message,
      commands: scored.map(({ c }) => ({ id: c.id, title: c.title })),
    };
  }

  /** What the model says the text asks for, if there is one and it is worth asking. */
  async function askModel(
    deps: D,
    typed: string,
    requestId: string | undefined
  ): Promise<{ choices?: Choice[]; problem?: AiProblem }> {
    const { ai } = deps;
    const chain = ai && needsModel(typed) ? await ai.chain('prompt') : [];
    if (!ai || chain.length === 0) return {};
    const [tags, workspaces, tabs] = await Promise.all([
      ai.vocabulary(MAX_TAG_NAMES),
      listWorkspaces(deps.db),
      deps.api.tabs.query({}),
    ]);
    // A parent covers its children, so it can be asked for even with no pages of its own.
    const all = [...tags, ...tags.flatMap(ancestorNames)];
    const task = requestTask(typed, {
      tags: [...new Map(all.map((name) => [fold(name), name])).values()],
      workspaces: workspaces.map((w) => ({ id: w.id, name: w.name })),
      openTabs: tabs.filter((t) => {
        const url = t.url || t.pendingUrl;
        return t.incognito !== true && isHttpUrl(url) && !deps.sites.isPrivateUrl(url);
      }).length,
    });
    const answer = await ai.cancellable(requestId, (signal) =>
      firstAnswer(chain, (p) => p.complete(task, signal), signal)
    );
    return {
      ...(answer.value ? { choices: answer.value } : {}),
      ...(answer.problem ? { problem: answer.problem } : {}),
    };
  }

  /** The choice with the words of the request that it has no use for. */
  async function withIgnored(deps: D, choice: Choice, typed: string): Promise<Choice> {
    const names =
      choice.command === 'open-workspace'
        ? (await listWorkspaces(deps.db)).filter((w) => w.id === choice.value).map((w) => w.name)
        : [];
    const ignored = unusedWords(choice, typed, names).join(' ');
    return ignored ? { ...choice, ignored } : choice;
  }

  async function resolveAll(deps: D, ctx: C | undefined, choices: readonly Choice[]) {
    const place = await helpers.place(deps, ctx);
    const found: Resolved[] = [];
    let note = '';
    for (const c of choices) {
      if (!REQUEST_COMMANDS.includes(c.command)) continue;
      const r = await resolveChoice(helpers.resolveDeps(deps), place, c);
      note ||= r.note;
      for (const f of r.found) {
        if (!found.some((o) => o.state === f.state)) found.push(f);
      }
    }
    return { found, note };
  }

  async function planText(
    deps: D,
    ctx: C | undefined,
    typed: string,
    requestId: string | undefined
  ): Promise<RequestReply> {
    if (isForbidden(typed)) return { status: 'refused', message: NEVER };
    const { choices, problem } = await askModel(deps, typed, requestId);
    if (problem === 'cancelled') return { status: 'refused', message: 'Cancelled.' };
    const decision: Decision = decide(typed, choices);
    const flag = decision.kind !== 'none' && decision.withoutAi ? { withoutAi: true } : {};
    const { found, note } = await resolveAll(
      deps,
      ctx,
      decision.kind === 'none'
        ? []
        : await Promise.all(decision.choices.map((c) => withIgnored(deps, c, typed)))
    );
    const [first] = found;
    if (!first) {
      return { ...(await closest(deps, ctx, typed, note || 'Not sure what you meant.')), ...flag };
    }
    if (decision.kind === 'ask') {
      return {
        status: 'ask',
        question: decision.question,
        options: found.map((o) => ({ label: o.summary, choice: o.choice })),
      };
    }
    if (found.length === 1) return { status: 'preview', preview: preview(deps, first), ...flag };
    const options = found.slice(0, MAX_OPTIONS);
    const when = options.every((o) => o.choice.command === 'snooze' && o.choice.when);
    return {
      status: 'ask',
      question:
        when && new Set(options.map((o) => o.choice.value)).size === 1
          ? 'When should they come back?'
          : 'Which did you mean?',
      options: options.map((o) => ({ label: o.summary, choice: o.choice })),
      ...flag,
    };
  }

  /** The preview of one specific choice. Never asks a second question. */
  async function planChoice(deps: D, ctx: C | undefined, choice: Choice): Promise<RequestReply> {
    const { found, note } = await resolveAll(deps, ctx, [choice]);
    return found.length === 1
      ? { status: 'preview', preview: preview(deps, found[0] as Resolved) }
      : closest(deps, ctx, choice.command, note || 'That is no longer clear.');
  }

  async function execute(
    deps: D,
    ctx: C | undefined,
    found: Resolved,
    confirm: string | undefined
  ): Promise<RequestRunReply> {
    const resolveDeps = helpers.resolveDeps(deps);
    const place = await helpers.place(deps, ctx);
    const done = (r: CommandReply): RequestRunReply =>
      r.confirm
        ? {
            status: 'confirm',
            summary: r.confirm.prompt.replace(/\s*Enter to confirm$/, ''),
            preview: preview(deps, found),
            commandConfirm: r.confirm.token,
          }
        : {
            status: 'done',
            summary: r.summary,
            ...(r.undo ? { undo: r.undo } : {}),
            ...(r.closeSurface ? { closeSurface: true } : {}),
          };
    const { run } = found;
    switch (run.kind) {
      case 'command':
        return done(await helpers.command(run.id, confirm, deps, ctx));
      case 'suspend':
        return done({
          summary: summariseSuspend(
            await suspendTabs(deps.api, run.tabIds, {
              keepCalls: true,
              now: deps.now,
              onReplaced: helpers.onReplaced(deps),
              hold: (t) => run.heldIds.has(t.id) || keptByRule(resolveDeps.sites, t),
            })
          ),
        });
      case 'stash': {
        const shared = await sharedGroupIdsOrUnknown(deps.api);
        if (!shared)
          return done({ summary: 'Could not read the tab groups. Nothing was stashed.' });
        const result = await stashTabs(deps.api, deps.db, run.tabs, {
          ...deps,
          skipGroupIds: shared,
          skipPinned: run.skipPinned,
        });
        return done({ summary: helpers.summariseStash(result) });
      }
      case 'snooze': {
        const request =
          run.groupId === undefined
            ? { tabIds: run.tabIds ?? [], wakeAt: run.wakeAt }
            : { groupId: run.groupId, wakeAt: run.wakeAt };
        return done({ summary: helpers.summariseSnooze(await createSnooze(deps, request)) });
      }
      case 'close': {
        // With words left over, a small close asks twice too. Above ten it already does.
        if (found.choice.ignored && run.only.size <= BULK_CONFIRM_ABOVE) {
          const base = cyrb53(`ignored ${found.state}`);
          if (!confirmTokenValid(confirm, base, deps.now())) {
            return done({
              summary: found.summary,
              confirm: { token: issueConfirmToken(base, deps.now()), prompt: found.summary },
            });
          }
        }
        const result = await bulkClose(resolveDeps.bulk, {
          action: run.action,
          host: run.host,
          protectedIds: place.protectedIds,
          only: run.only,
          ...(confirm === undefined ? {} : { confirm }),
        });
        return done(summariseBulkClose(result));
      }
      case 'move':
        return done(await runMoveSite(resolveDeps.bulk, run.host));
      case 'workspace': {
        const r = await openWorkspace(deps, run.id, {
          windowId: place.windowId,
          ...(confirm === undefined ? {} : { confirm }),
        });
        return done(
          r.status === 'confirm'
            ? { summary: r.summary, confirm: { token: r.token, prompt: r.summary } }
            : { summary: r.summary, closeSurface: r.status === 'opened' || r.status === 'jumped' }
        );
      }
    }
  }

  return {
    async 'request.plan'(raw: unknown, deps: D, ctx?: C): Promise<RequestReply> {
      const args = object(raw, ['text', 'choice', 'requestId']);
      if ((args.text === undefined) === (args.choice === undefined)) throw bad();
      const requestId = args.requestId === undefined ? undefined : text(args.requestId, 100);
      const typed = args.text === undefined ? undefined : text(args.text, MAX_REQUEST).trim();
      const choice = args.choice === undefined ? undefined : choiceArg(args.choice);
      if (await helpers.inPrivateWindow(deps, ctx)) {
        return { status: 'refused', message: PRIVATE_REFUSAL };
      }
      await deps.sites.ready();
      return choice ? planChoice(deps, ctx, choice) : planText(deps, ctx, typed ?? '', requestId);
    },

    async 'request.run'(raw: unknown, deps: D, ctx?: C): Promise<RequestRunReply> {
      const args = object(raw, ['choice', 'token', 'commandConfirm']);
      const choice = choiceArg(args.choice);
      const token = text(args.token, 200);
      const confirm =
        args.commandConfirm === undefined ? undefined : text(args.commandConfirm, 200);
      if (await helpers.inPrivateWindow(deps, ctx)) {
        return { status: 'refused', message: PRIVATE_REFUSAL };
      }
      await deps.sites.ready();
      const { found } = await resolveAll(deps, ctx, [choice]);
      const [now] = found;
      if (found.length !== 1 || !now || !confirmTokenValid(token, cyrb53(now.state), deps.now())) {
        const again = await planChoice(deps, ctx, choice);
        return again.status === 'preview' ? { ...again, changed: true } : again;
      }
      return execute(deps, ctx, now, confirm);
    },
  };
}
