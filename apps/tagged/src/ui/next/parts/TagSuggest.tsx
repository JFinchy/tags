import {
  type FocusEvent,
  type KeyboardEvent,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { MAX_NEW_LEVELS, normaliseTagName, tagKey } from '../../../domain/tags/names';
import { Icon } from '../icons';
import { rankTags, type Suggestion, type TagOption } from './tag-rank';

const ROW = 34;

/**
 * `draft`: collects tags for some pages; Enter with nothing typed is left to the caller.
 * `space`: adds one tag at a time to a list. `list`: the text itself is the list, with commas.
 */
export type TagFieldKind = 'draft' | 'space' | 'list';

export interface TagSuggestProps {
  kind: TagFieldKind;
  value: string;
  onChange: (value: string) => void;
  /** `draft` and `space`: a tag was chosen or typed. */
  onTake?: (name: string) => void;
  /** Your tags. Tags hidden while presenting must not be in here. */
  tags: readonly TagOption[];
  /** Tags already there: never offered. */
  used?: readonly string[];
  ariaLabel: string;
  placeholder?: string;
  disabled?: boolean;
  autoFocus?: boolean;
}

/** What a new tag would be called: the rules the worker uses. '' when it cannot be one. */
function cleanName(typed: string): string {
  const name = normaliseTagName(typed).split('/').filter(Boolean).join('/');
  return name.split('/').length > MAX_NEW_LEVELS ? '' : name;
}

/** The tag being typed: between the commas around the cursor. */
function wordAt(value: string, cursor: number) {
  const from = value.lastIndexOf(',', cursor - 1) + 1;
  const next = value.indexOf(',', cursor);
  return { from: cursor === 0 ? 0 : from, to: next < 0 ? value.length : next };
}

function Lit({ name, q }: { name: string; q: string }) {
  const i = q ? name.toLowerCase().indexOf(q) : -1;
  if (i < 0) return name;
  return (
    <>
      {name.slice(0, i)}
      <mark>{name.slice(i, i + q.length)}</mark>
      {name.slice(i + q.length)}
    </>
  );
}

/** A tag field with your own tags offered under it, the same in every place (`tags-b2y9`). */
export function TagSuggest({
  kind,
  value,
  onChange,
  onTake,
  tags,
  used = [],
  ariaLabel,
  placeholder,
  disabled = false,
  autoFocus = false,
}: TagSuggestProps) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(value.length);
  /** Undefined: the default for what is typed. */
  const [picked, setPicked] = useState<number>();
  const [box, setBox] = useState<{ left: number; top: number; width: number; up: boolean }>();
  /** `list`: where the cursor goes once the chosen name is in the text. */
  const moveTo = useRef<number | undefined>(undefined);

  const word = wordAt(value, Math.min(cursor, value.length));
  const typed = value.slice(word.from, kind === 'list' ? Math.max(word.from, cursor) : word.to);
  const q = tagKey(cleanName(typed));
  const make = cleanName(typed);

  const list = useMemo<Suggestion[]>(() => {
    const has = new Set(used.map(tagKey));
    if (kind === 'list')
      for (const other of `${value.slice(0, word.from)},${value.slice(word.to)}`.split(','))
        has.add(tagKey(other));
    const found = rankTags(tags, q, has);
    const exact = found[0]?.rank === 0;
    if (kind === 'list') return found.length === 1 && exact ? [] : found;
    if (make && !has.has(q) && !exact) found.push({ name: make, make: true, rank: 9 });
    return found;
  }, [kind, make, q, tags, used, value, word.from, word.to]);

  const showing = open && !disabled && list.length > 0 && !(kind === 'draft' && !q);
  const last = list.length - 1;
  const usual = q && (list[0]?.rank ?? 9) < 3 ? 0 : list[last]?.make ? last : -1;
  const at = Math.min(picked ?? usual, last);

  const place = useCallback(() => {
    const field = input.current?.closest('.field') ?? input.current;
    if (!field) return;
    const r = field.getBoundingClientRect();
    const width = kind === 'draft' ? r.width : Math.min(Math.max(r.width, 270), 380);
    const height = list.length * ROW + 10;
    const up = r.bottom + height + 14 > window.innerHeight && r.top > height + 14;
    setBox({
      left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)),
      top: up ? r.top - height - 6 : r.bottom + 6,
      width,
      up,
    });
  }, [kind, list.length]);
  useLayoutEffect(() => {
    if (showing) place();
  }, [showing, place]);
  // Once more when the panel has slid into place; a scroll or a resize puts the list away.
  useEffect(() => {
    if (!showing) return;
    const timer = setTimeout(place, 300);
    const close = () => setOpen(false);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [showing, place]);
  useLayoutEffect(() => {
    if (moveTo.current === undefined) return;
    input.current?.setSelectionRange(moveTo.current, moveTo.current);
    moveTo.current = undefined;
  });

  const take = (name: string) => {
    setOpen(false);
    setPicked(undefined);
    if (kind !== 'list') {
      onChange('');
      onTake?.(name);
      return;
    }
    const rest = value.slice(word.to).replace(/^,\s*/, '');
    const start = `${value.slice(0, word.from).trimEnd()}${word.from ? ' ' : ''}${name}, `;
    moveTo.current = start.length;
    setCursor(start.length);
    onChange(start + rest);
  };

  const change = (text: string, position: number) => {
    setPicked(undefined);
    setOpen(true);
    setCursor(position);
    if (kind === 'list' || !text.includes(',')) return onChange(text);
    // A comma keeps exactly what was typed; a pasted list gives one tag for each.
    const names = text.split(',');
    const rest = names.pop() ?? '';
    const has = new Set(used.map(tagKey));
    for (const name of names.map(cleanName)) {
      if (!name || has.has(tagKey(name))) continue;
      has.add(tagKey(name));
      onTake?.(name);
    }
    onChange(rest.trimStart());
    setCursor(rest.trimStart().length);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.altKey || e.metaKey || e.ctrlKey || e.nativeEvent.isComposing || e.keyCode === 229)
      return;
    const stop = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (!showing) {
      if (e.key === 'ArrowDown' && kind !== 'draft') {
        stop();
        setOpen(true);
      }
      return;
    }
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (step) {
      stop();
      setPicked(at < 0 ? (step > 0 ? 0 : last) : (at + step + list.length) % list.length);
    } else if (e.key === 'Escape') {
      stop(); // only the list: the panel under it stays
      setOpen(false);
    } else if ((e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey && q)) && list[at]) {
      stop();
      take(list[at].name);
    }
  };

  const onBlur = (e: FocusEvent<HTMLInputElement>) => {
    setOpen(false);
    if (kind === 'space') onChange('');
    else if (kind === 'list' && /,\s*$/.test(e.target.value))
      onChange(e.target.value.replace(/,\s*$/, ''));
  };

  return (
    <>
      <input
        ref={input}
        type="text"
        className={kind === 'draft' ? undefined : 'text'}
        data-part="input"
        role="combobox"
        aria-label={ariaLabel}
        aria-autocomplete="list"
        aria-expanded={showing}
        aria-controls={showing ? id : undefined}
        aria-activedescendant={showing && at >= 0 ? `${id}-${at}` : undefined}
        autoComplete="off"
        spellCheck={false}
        placeholder={placeholder}
        disabled={disabled}
        // biome-ignore lint/a11y/noAutofocus: the panel this is in was opened to type a tag
        autoFocus={autoFocus}
        value={value}
        onChange={(e) => change(e.target.value, e.target.selectionStart ?? e.target.value.length)}
        onSelect={(e) => setCursor(e.currentTarget.selectionStart ?? value.length)}
        onClick={() => setOpen(true)}
        onKeyDown={onKeyDown}
        onBlur={onBlur}
      />
      {showing ? (
        <div
          id={id}
          role="listbox"
          aria-label="Tag suggestions"
          data-part="suggestions"
          className={box?.up ? 'sugs up' : 'sugs'}
          style={box ? { left: box.left, top: box.top, width: box.width } : undefined}
        >
          {list.map((s, i) => (
            // biome-ignore lint/a11y/useKeyWithClickEvents: the field has the keys
            <div
              key={s.make ? '+' : s.name}
              id={`${id}-${i}`}
              role="option"
              tabIndex={-1}
              aria-selected={i === at}
              className="sug"
              data-part="suggestion"
              // The field keeps the keyboard.
              onMouseDown={(e) => e.preventDefault()}
              onMouseMove={() => i !== at && setPicked(i)}
              onClick={() => take(s.name)}
            >
              {s.make ? (
                <>
                  <Icon name="plus" />
                  <span className="why">
                    New tag <b dir="auto">#{s.name}</b>
                  </span>
                </>
              ) : (
                <>
                  <span className={`tg c-${s.color ?? 'grey'}`} data-part="tag" data-n={s.name}>
                    <bdi>
                      <Lit name={s.name} q={q} />
                    </bdi>
                  </span>
                  <span className="why">{s.why}</span>
                  <span className="n">
                    {s.count} {s.count === 1 ? 'page' : 'pages'}
                  </span>
                </>
              )}
            </div>
          ))}
        </div>
      ) : null}
    </>
  );
}
