import { useEffect, useRef, useState } from 'react';
import type { TidyMode, TidyPlan } from '../../../../domain/ai/tidy';
import { problemText, sourceText } from '../../../ai-problem';
import { Button, LinkButton } from '../../parts';
import { hostOf, Line, many, Pick, SaidBar, Screen } from '../../Screen';
import { useLoad, useRun } from '../../use-rpc';
import type { Run, ScreenProps } from '../kit';

type Plan = Extract<TidyPlan, { status: 'ok' }>;

/** Tabs that seem to belong together: look, change, then make the groups (`tags-lw33`). */
export function TidyScreen({ transport, onBack }: ScreenProps) {
  const state = useRun();
  return (
    <Screen title="Suggest tab groups" onBack={onBack}>
      <TidyPart transport={transport} state={state} />
      <SaidBar state={state} />
    </Screen>
  );
}

export function TidyPart({
  transport,
  state,
  groupsOnly = false,
  onGrouped,
}: Pick<ScreenProps, 'transport'> & {
  state: Run;
  /** The setup never offers to close anything. */
  groupsOnly?: boolean;
  /** What was made and its Undo, for after this page is gone; undefined once it is taken back. */
  onGrouped?: (made: { id: string; summary: string } | undefined) => void;
}) {
  const windows = useLoad(transport, 'tidy.windows').value;
  const [all, setAll] = useState(false);
  const [plans, setPlans] = useState<Plan[]>();
  const [none, setNone] = useState('');
  const [looking, setLooking] = useState(false);
  const request = useRef('');
  const { run } = state;

  useEffect(() => {
    let alive = true;
    const requestId = crypto.randomUUID();
    request.current = requestId;
    setPlans(undefined);
    setNone('');
    setLooking(true);
    (async () => {
      if (all) return (await transport.send('tidy.planAll', { requestId })).plans;
      const plan = await transport.send('tidy.plan', { requestId });
      if (plan.status === 'ok') return [plan];
      if (plan.reason === 'private-window') throw new Error('private');
      return [];
    })()
      .then(
        (found) => {
          if (!alive) return;
          setPlans(found);
          if (!found.length) setNone('No tabs belong together right now.');
        },
        (e: Error) => {
          if (!alive) return;
          setNone(
            e.message === 'private'
              ? 'This does not work in private windows.'
              : 'Tagged could not look at your tabs. Go back and try again.'
          );
        }
      )
      .finally(() => alive && setLooking(false));
    return () => {
      alive = false;
      transport.send('ai.cancel', { requestId })?.catch(() => undefined);
    };
  }, [transport, all]);

  const edit = (w: number, change: (groups: Plan['groups']) => Plan['groups']) =>
    setPlans((old) =>
      old?.map((p, i) =>
        i === w ? { ...p, groups: change(p.groups).filter((g) => g.tabs.length > 0) } : p
      )
    );
  const groups = plans?.flatMap((p) => p.groups) ?? [];
  const tabs = groups.reduce((n, g) => n + g.tabs.length, 0);

  const apply = (mode: TidyMode) => {
    const chosen = (plans ?? [])
      .filter((p) => p.groups.length)
      .map((p) => ({
        windowId: p.windowId,
        groups: p.groups.map((g) => ({
          name: g.name,
          tabs: g.tabs.map(({ tabId, url }) => ({ tabId, url })),
        })),
      }));
    const [first] = chosen;
    if (!first) return;
    void run(async () => {
      const done =
        chosen.length > 1
          ? await transport.send('tidy.applyAll', { windows: chosen })
          : await transport.send('tidy.apply', { ...first, mode });
      setPlans([]);
      setNone('Done.');
      const undo = done.undo;
      if (!undo) return done.summary;
      if (undo.kind === 'group') onGrouped?.({ id: undo.id, summary: done.summary });
      const op = undo.kind === 'group' ? 'tidy.undo' : 'tabs.bulkUndo';
      return {
        text: done.summary,
        undo: async () => {
          const { summary } = await transport.send(op, { id: undo.id });
          onGrouped?.(undefined);
          return summary;
        },
      };
    });
  };
  const others = windows?.others ?? 0;

  return (
    <>
      <p className="soft">
        Nothing moves until you say so. Pinned tabs and tabs already in a group stay where they are.
      </p>
      {others > 0 ? (
        <Pick
          label="Look at"
          value={all ? 'all' : 'one'}
          choices={[
            ['one', 'This window'],
            ['all', 'Every window, each on its own'],
          ]}
          disabled={state.busy}
          onChange={(v) => setAll(v === 'all')}
        />
      ) : null}
      {looking ? (
        <output className="line">
          <span className="soft">Looking for tabs that belong together…</span>
          <LinkButton
            onClick={() =>
              void transport
                .send('ai.cancel', { requestId: request.current })
                .catch(() => undefined)
            }
          >
            Do not wait for AI names
          </LinkButton>
        </output>
      ) : null}
      {none && !groups.length ? <output>{none}</output> : null}
      {plans?.map((plan, w) => {
        const before = plans.slice(0, w).reduce((n, p) => n + p.groups.length, 0);
        if (!plan.groups.length) return null;
        return (
          <div key={plan.windowId}>
            <p className="soft small">
              {plans.length > 1 ? `Window ${w + 1}. ` : ''}
              {plan.method === 'meaning' ? 'By what they are about.' : 'By site.'}{' '}
              {plan.namedBy ? `Names: ${sourceText(plan.namedBy, plan.namedModel)}.` : ''}
              {plan.left ? ` ${many(plan.left, 'tab')} left alone.` : ''}
              {plan.problem ? ` ${problemText(plan.problem)}` : ''}
            </p>
            {plan.groups.map((group, i) => (
              <section
                // biome-ignore lint/suspicious/noArrayIndexKey: names are being typed
                key={i}
                className="section"
                data-part="section"
                aria-label={`Group ${before + i + 1}`}
              >
                <header>
                  <input
                    className="text short"
                    dir="auto"
                    maxLength={40}
                    aria-label={`Name of group ${before + i + 1}`}
                    value={group.name}
                    onChange={(e) =>
                      edit(w, (l) =>
                        l.map((g, j) => (j === i ? { ...g, name: e.target.value } : g))
                      )
                    }
                  />
                  <span className="soft small">
                    {many(group.tabs.length, 'tab')}
                    {group.source === 'rule' ? ', from a habit you accepted' : ''}
                  </span>
                  <span className="right" />
                  <LinkButton
                    disabled={state.busy}
                    aria-label={`Not this group: ${group.name}`}
                    onClick={() => edit(w, (l) => l.filter((_, j) => j !== i))}
                  >
                    Not this group
                  </LinkButton>
                </header>
                {group.tabs.map((t) => (
                  <Line
                    key={t.tabId}
                    title={t.title}
                    detail={hostOf(t.url)}
                    site={hostOf(t.url)}
                    url={t.url}
                  >
                    <LinkButton
                      disabled={state.busy}
                      aria-label={`Leave ${t.title} out`}
                      onClick={() =>
                        edit(w, (l) =>
                          l.map((g, j) =>
                            j === i ? { ...g, tabs: g.tabs.filter((x) => x.tabId !== t.tabId) } : g
                          )
                        )
                      }
                    >
                      Leave out
                    </LinkButton>
                  </Line>
                ))}
              </section>
            ))}
          </div>
        );
      })}
      {groups.length ? (
        <div className="line">
          <Button variant="go" disabled={state.busy} onClick={() => apply('group')}>
            Make {many(groups.length, 'group')}
          </Button>
          {groupsOnly || (plans?.length ?? 0) > 1 ? null : (
            <Button disabled={state.busy} onClick={() => apply('stash')}>
              Save and close {tabs === 1 ? 'this tab' : `these ${tabs} tabs`} instead
            </Button>
          )}
        </div>
      ) : null}
    </>
  );
}
