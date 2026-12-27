import { type ReactNode, useId, useRef, useState } from 'react';
import { isBuiltinSiteRule } from '../../../domain/sites/builtins';
import {
  DUPLICATE_ACTIONS,
  DUPLICATE_MATCH_MODES,
  MAX_DEFAULT_TAGS,
  MAX_DESCRIPTION,
  MAX_NAME,
  MEMORY_MODES,
  SHELF_OVERRIDES,
} from '../../../domain/sites/types';
import type { PaletteTransport } from '../../runtime-client';
import type { PaletteSurface } from '../../TaggedApp';
import { Button, LinkButton, pressOnce, Small, TagSuggest } from '../parts';
import { type Choice, Line, many, Part, Pick, Tick, Waiting } from '../Screen';
import { SAME } from '../same-page';
import { useTagOptions } from '../tag-source';
import { useLoad } from '../use-rpc';
import {
  addressOf,
  bodyOf,
  DUPLICATE,
  groupName,
  homeFrom,
  IDLE,
  intoGroup,
  MEMORY,
  OPEN,
  type OpenKind,
  openKind,
  type Patch,
  type Rule,
  ruleFor,
  type SiteProps,
  type SiteTools,
  says,
  type Target,
  widerRules,
} from './rule';
import type { useRules } from './use-rules';

const from = <T extends string>(values: readonly T[], label: Record<T, string>): Choice<T>[] =>
  values.map((v) => [v, label[v]]);
// Each list holds every value the worker accepts, so an exact rule can cancel a wider one.
const DUPLICATES = from(DUPLICATE_ACTIONS, DUPLICATE);
const SAMES = from(DUPLICATE_MATCH_MODES, SAME);
const IDLES = from(SHELF_OVERRIDES, IDLE);
const MEMORIES = from(MEMORY_MODES, MEMORY);
const OPENS = from(['group', 'window', 'anywhere'] as const, OPEN);

/** A line of text saved when it is left, or with Enter. */
function Typed({
  label,
  hint,
  value,
  placeholder,
  maxLength,
  long,
  disabled,
  onSave,
}: {
  label: string;
  hint?: string;
  value: string;
  placeholder?: string;
  maxLength?: number;
  long?: boolean;
  disabled?: boolean;
  /** Answers false to say it cannot be used; the text stays to be mended. */
  onSave: (text: string) => boolean;
}) {
  const id = useId();
  const [text, setText] = useState(value);
  const [shown, setShown] = useState(value);
  const [bad, setBad] = useState(false);
  if (shown !== value) {
    setShown(value);
    setText(value);
    setBad(false);
  }
  const save = () => setBad(text.trim() !== value && !onSave(text.trim()));
  const shared = {
    id,
    className: 'text',
    'data-part': 'input',
    value: text,
    placeholder,
    maxLength,
    disabled,
    'aria-invalid': bad || undefined,
    'aria-describedby': hint ? `${id}h` : undefined,
    onBlur: save,
  };
  return (
    <div className="say" data-part="sentence">
      <label htmlFor={id}>{label}</label>
      {long ? (
        <textarea {...shared} rows={2} onChange={(e) => setText(e.target.value)} />
      ) : (
        <input
          {...shared}
          type="text"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && save()}
        />
      )}
      {hint ? (
        <span id={`${id}h`} className={bad ? 'from bad-text' : 'from'}>
          {hint}
        </span>
      ) : null}
    </div>
  );
}

/** Tags with commas between them, saved when the field is left. */
function TagsLine({
  value,
  placeholder,
  hint,
  disabled,
  transport,
  onSave,
}: {
  value: readonly string[];
  placeholder: string;
  hint: string;
  disabled: boolean;
  transport: PaletteTransport;
  onSave: (tags: string[]) => void;
}) {
  const saved = value.join(', ');
  const [text, setText] = useState(saved);
  const [shown, setShown] = useState(saved);
  const box = useRef<HTMLDivElement>(null);
  const tags = useTagOptions(transport);
  if (shown !== saved) {
    setShown(saved);
    setText(saved);
  }
  const save = () => {
    const names = text.split(',').map((t) => t.trim().replace(/^#/, '').trim());
    const next = [...new Set(names.filter(Boolean))].slice(0, MAX_DEFAULT_TAGS);
    setText(next.join(', '));
    if (next.join(', ') !== saved) onSave(next);
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: only hears the field inside being left
    <div
      ref={box}
      className="say"
      data-part="sentence"
      onBlur={(e) => !box.current?.contains(e.relatedTarget) && save()}
    >
      <span>When I save a page, add</span>
      <span>
        <TagSuggest
          kind="list"
          value={text}
          onChange={setText}
          tags={tags}
          ariaLabel="When I save a page, add"
          placeholder={placeholder}
          disabled={disabled}
        />
      </span>
      <span className="from">{hint}</span>
    </div>
  );
}

/** One rule, written as sentences. Changes save as they are made. */
function Editor({
  store,
  target,
  transport,
  surface,
}: {
  store: ReturnType<typeof useRules>;
  target: Target;
  transport: PaletteTransport;
  surface: PaletteSurface;
}) {
  const rules = store.value?.rules ?? [];
  const own = ruleFor(rules, target);
  const wider = widerRules(rules, target, own);
  const canSplit = useLoad(transport, 'layouts.state').value?.canSplit === true;
  const inDialog = surface === 'popover';
  // Turning privacy off again is only for the full page, so the dialog cannot save such a rule.
  const locked = inDialog && own?.private !== undefined;
  const set = (patch: Patch) => store.change(target, patch);

  /** The wider rule that decides something this one leaves open, and what it says. */
  const above = <T,>(read: (r: Rule) => T | undefined) => {
    const rule = wider.find((r) => read(r) !== undefined);
    return rule && { value: read(rule) as T, name: rule.name ?? rule.pattern };
  };
  const source = (mine: boolean, up: { name: string } | undefined, normal: string) =>
    mine ? 'Set by this rule' : up ? `Following ${up.name}` : normal;

  const list = <T extends string>(
    label: string,
    choices: readonly Choice<T>[],
    read: (r: Rule) => T | undefined,
    normal: readonly [choice: string, hint: string],
    save: (value: T | undefined) => void
  ) => {
    const up = above(read);
    const mine = own && read(own);
    const theirs = up && choices.find(([v]) => v === up.value)?.[1];
    return (
      <Pick<T | ''>
        label={label}
        hint={source(mine !== undefined, up, normal[1])}
        value={mine ?? ''}
        disabled={locked}
        choices={[['', up ? `Follow ${up.name}: ${theirs}` : normal[0]], ...choices]}
        onChange={(v) => save(v || undefined)}
      />
    );
  };
  /** A switch shows what applies here. Set to what a wider rule says, it leaves it to that rule. */
  const flag = (
    label: string,
    hint: ReactNode,
    key: 'private' | 'autoTags' | 'openBeside',
    normal: boolean,
    disabled = false
  ) => {
    const up = above((r) => r[key]);
    const usual = up?.value ?? normal;
    const mine = own?.[key];
    return (
      <Tick
        label={label}
        hint={
          <>
            {hint} {mine !== undefined || up ? `${source(mine !== undefined, up, '')}.` : ''}
          </>
        }
        checked={mine ?? usual}
        disabled={disabled || locked}
        onChange={(on) => set({ [key]: on === usual ? undefined : on })}
      />
    );
  };

  const upTags = above((r) => (r.defaultTags?.length ? r.defaultTags : undefined));
  const kind = openKind(own?.openIn);
  const upHome = above((r) => r.homeUrl);
  const duplicates = (patch: Partial<NonNullable<Rule['duplicates']>>) =>
    store.change(target, (now) => {
      const next = Object.entries({ ...now?.duplicates, ...patch }).filter(([, v]) => v);
      return { duplicates: next.length ? Object.fromEntries(next) : undefined };
    });
  const siteName = (target.key.split('/')[0] as string).replace(/^\*\./, '');
  const [more] = useState(() => !!own && Object.keys(bodyOf('', own, {})).some((k) => MORE.has(k)));

  return (
    <div className="rule">
      {locked ? (
        <p className="small">
          This rule says something about privacy, so it is changed in the full page only.
        </p>
      ) : null}
      <TagsLine
        value={own?.defaultTags ?? []}
        placeholder={
          upTags ? `${upTags.value.join(', ')} (from ${upTags.name})` : 'tags, separated by commas'
        }
        hint={source(!!own?.defaultTags?.length, upTags, 'Nothing is added')}
        disabled={locked}
        transport={transport}
        onSave={(tags) => set({ defaultTags: tags.length ? tags : undefined })}
      />
      {list(
        'If a page is already open',
        DUPLICATES,
        (r) => r.duplicates?.action,
        ['Do what I normally do', 'Normally: what Duplicates in Settings says'],
        (action) => duplicates({ action })
      )}
      {list(
        'When I stop using a tab',
        IDLES,
        (r) => r.shelf,
        ['Do what I normally do', 'Normally: what Closing idle tabs in Settings says'],
        (shelf) => set({ shelf })
      )}
      {list(
        'To save memory',
        MEMORIES,
        (r) => r.memory,
        ['Let Chrome decide', 'Chrome unloads tabs you have not used'],
        (memory) => set({ memory })
      )}
      {list<OpenKind>(
        'Open new pages',
        OPENS,
        (r) => openKind(r.openIn),
        ['Wherever they open', 'Never moves a tab that is already open'],
        (to) => set({ openIn: to === 'group' ? intoGroup(siteName) : to })
      )}
      {kind === 'group' ? (
        <Typed
          label="Name of the group"
          value={groupName(own?.openIn)}
          hint="A group needs a name"
          maxLength={MAX_NAME}
          disabled={locked}
          onSave={(name) => {
            const openIn = intoGroup(name);
            if (openIn) set({ openIn });
            return openIn !== undefined;
          }}
        />
      ) : null}
      <Typed
        label="Its home page"
        value={own?.homeUrl ?? ''}
        placeholder={upHome ? `${upHome.value} (from ${upHome.name})` : '/inbox'}
        hint="A page on this site. A pinned tab gets “Back to home” in the commands"
        disabled={locked}
        onSave={(typed) => {
          const homeUrl = typed ? homeFrom(typed, target.key) : undefined;
          if (typed && !homeUrl) return false;
          set({ homeUrl });
          return true;
        }}
      />
      {inDialog ? null : (
        <div className="line-tick">
          {flag(
            'Private',
            'Tagged ignores this site completely: never saved, searched, counted or closed. Pages saved before are hidden, and what Tagged remembered about them is cleaned.',
            'private',
            false
          )}
        </div>
      )}
      <details className="more" open={more}>
        <summary>More for this rule</summary>
        {list(
          'The same page means',
          SAMES,
          (r) => r.duplicates?.match,
          ['Do what I normally do', 'Normally: what Duplicates in Settings says'],
          (match) => duplicates({ match })
        )}
        {canSplit || own?.openBeside !== undefined
          ? flag(
              'Open links beside the page I am on',
              'A link to this site that opens a new tab opens in split view.',
              'openBeside',
              false
            )
          : null}
        {flag(
          'Add my work tags',
          'Such as #pr on a pull request, while work tags are on in Developer options.',
          'autoTags',
          true
        )}
        <Typed
          label="Name of this rule"
          value={own?.name ?? ''}
          hint="Used for its tab groups and in the lists here"
          maxLength={MAX_NAME}
          disabled={locked}
          onSave={(name) => {
            set({ name: name || undefined });
            return true;
          }}
        />
        <Typed
          label="A note to yourself"
          value={own?.description ?? ''}
          hint="Kept on this device"
          maxLength={MAX_DESCRIPTION}
          long
          disabled={locked}
          onSave={(description) => {
            set({ description });
            return true;
          }}
        />
      </details>
      <div className="line">
        {own && !locked && !isBuiltinSiteRule(own.id) ? (
          <Button variant="bad" {...pressOnce(() => store.remove(own))}>
            Remove these rules
          </Button>
        ) : null}
        <span className="soft small">
          Changes save as you make them. The more exact address wins.
        </span>
      </div>
    </div>
  );
}
const MORE = new Set(['name', 'autoTags', 'openBeside']);

/** What Tagged does by itself on one site, and every rule there is (`tags-sq37`). */
export function RulesPart({
  store,
  site,
  part,
  origin,
  transport,
  surface,
  perms,
  tools,
  onOpenFull,
}: SiteProps & {
  tools?: SiteTools;
  store: ReturnType<typeof useRules>;
  site: string;
  /** The first part of the page's path, as an address; '' when there is none. */
  part: string;
  origin: string;
  transport: PaletteTransport;
  surface: PaletteSurface;
}) {
  const [narrow, setNarrow] = useState(false);
  const [picked, setPicked] = useState<Target>();
  const [typed, setTyped] = useState('');
  const { value, failed, load, bar } = store;
  const target: Target = picked ?? { key: narrow && part ? part : site };
  const count = useLoad(transport, 'sites.matchCount', ['tabs'], { pattern: target.key }).value;
  if (!value) return <Waiting failed={failed} load={load} />;

  const isFull = surface === 'full-tab';
  const mine = value.rules.filter((r) => !isBuiltinSiteRule(r.id));
  const add = () => {
    const key = addressOf(typed);
    if (!key)
      return bar.setSaid({ text: 'Type an address, such as *.example.com or site.com/docs.' });
    setPicked({ key });
    setTyped('');
  };
  return (
    <>
      {target.key ? (
        <>
          <div className="line">
            <span>On</span>
            {picked ? (
              <>
                <b dir="auto">{picked.key}</b>
                {site ? (
                  <LinkButton onClick={() => setPicked(undefined)}>Back to {site}</LinkButton>
                ) : null}
              </>
            ) : (
              <fieldset className="seg" data-part="segments" aria-label="What the rules are for">
                <button
                  type="button"
                  data-part="segment"
                  aria-pressed={!narrow || !part}
                  onClick={() => setNarrow(false)}
                >
                  all of {site}
                </button>
                {part ? (
                  <button
                    type="button"
                    data-part="segment"
                    aria-pressed={narrow}
                    onClick={() => setNarrow(true)}
                  >
                    only {part}
                  </button>
                ) : null}
              </fieldset>
            )}
            {count?.ok ? (
              <span className="soft small">{many(count.count, 'open tab')} now</span>
            ) : null}
          </div>
          <Editor
            key={`${target.id ?? ''} ${target.key}`}
            store={store}
            target={target}
            transport={transport}
            surface={surface}
          />
          {picked ? null : (
            <div className="line">
              {isFull && tools ? (
                <tools.ClearSite transport={transport} perms={perms} origin={origin} bar={bar} />
              ) : (
                <Button onClick={() => void onOpenFull('stored-data').catch(() => undefined)}>
                  Clear this site’s data in the full page
                </Button>
              )}
              <span className="soft small">
                Files and values stored by {origin}. This cannot be undone. Cookies stay, so you may
                remain signed in.
              </span>
            </div>
          )}
        </>
      ) : null}
      <Part title="All your rules" aside={String(mine.length)}>
        {value.syncOk ? null : (
          <p role="alert">Chrome Sync could not be read, so only this device’s rules are here.</p>
        )}
        {value.invalid ? (
          <p role="alert">
            {many(value.invalid, 'stored rule')} cannot be used and{' '}
            {value.invalid === 1 ? 'is' : 'are'} ignored. If one was for a private site, add it
            again.
          </p>
        ) : null}
        {[...mine, ...value.rules.filter((r) => isBuiltinSiteRule(r.id))].map((r) => {
          const builtin = isBuiltinSiteRule(r.id);
          const local = value.localOnly.includes(r.id) ? '. On this device only' : '';
          return (
            <Line
              key={r.id}
              title={r.name ? `${r.name}, ${r.pattern}` : r.pattern}
              detail={
                builtin
                  ? `Built in: adds your work tags on every site${r.autoTags === false ? '. Off' : ''}`
                  : `${says(r)}${local}`
              }
            >
              <LinkButton
                aria-label={`Edit the rule for ${r.pattern}`}
                onClick={() => setPicked({ key: addressOf(r.pattern) || r.pattern, id: r.id })}
              >
                Edit
              </LinkButton>
              {builtin || (!isFull && surface === 'popover' && r.private !== undefined) ? null : (
                <LinkButton
                  aria-label={`Delete the rule for ${r.pattern}`}
                  {...pressOnce(() => {
                    store.remove(r);
                    if (picked?.id === r.id) setPicked(undefined);
                  })}
                >
                  Delete
                </LinkButton>
              )}
            </Line>
          );
        })}
        {surface === 'popover' ? (
          <Small>
            Private sites are not named here.{' '}
            <LinkButton onClick={() => void onOpenFull('private-sites').catch(() => undefined)}>
              See them in the full page
            </LinkButton>
          </Small>
        ) : null}
        <form
          className="line"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <input
            className="text short"
            data-part="input"
            aria-label="Address for a new rule"
            placeholder="*.example.com or site.com/docs"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
          />
          <Button type="submit">Add rule</Button>
        </form>
      </Part>
    </>
  );
}
