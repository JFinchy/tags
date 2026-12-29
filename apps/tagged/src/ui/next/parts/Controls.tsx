import {
  type ButtonHTMLAttributes,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { Icon } from '../icons';

interface About {
  /** What it is about, for who cannot see the row it is in: “Undo: Closed 3 tabs”. */
  of?: string | undefined;
}
const named = (words: ReactNode, of: string | undefined) => of && `${words}: ${of}`;

export function Button({
  variant = 'default',
  className,
  of,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & About & { variant?: 'default' | 'go' | 'bad' }) {
  const cls = ['btn', variant === 'go' ? 'go' : variant === 'bad' ? 'bad' : '', className ?? '']
    .filter(Boolean)
    .join(' ');
  return (
    <button
      type="button"
      className={cls}
      data-part="button"
      aria-label={named(props.children, of)}
      {...props}
    />
  );
}

/**
 * For a button that deletes, or asks to. When it did, the button may be about something else: the
 * rest of a double click, or of holding Enter, must not press that too.
 */
export const pressOnce = (work: () => void) => ({
  onKeyDown: (e: { repeat: boolean; preventDefault(): void }) => {
    if (e.repeat) e.preventDefault();
  },
  onClick: (e: { detail: number }) => {
    if (e.detail <= 1) work();
  },
});

export function LinkButton({
  danger = false,
  className,
  of,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & About & { danger?: boolean }) {
  const cls = ['link', danger ? 'bad' : '', className ?? ''].filter(Boolean).join(' ');
  return (
    <button
      type="button"
      className={cls}
      data-part="link"
      aria-label={named(props.children, of)}
      {...props}
    />
  );
}

export function Checkbox({
  checked,
  indeterminate = false,
  onChange,
  label,
  disabled = false,
}: {
  checked: boolean;
  indeterminate?: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
  disabled?: boolean;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate;
  }, [indeterminate]);
  return (
    <input
      ref={ref}
      type="checkbox"
      className="cb"
      data-part="checkbox"
      checked={checked}
      disabled={disabled}
      aria-label={label}
      onChange={(e) => onChange(e.target.checked)}
    />
  );
}

export function Switch({
  checked,
  onChange,
  label,
  description,
  disabled = false,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
}) {
  return (
    <label className="set-item" data-part="tick">
      <span>
        <b>{label}</b>
        {description ? <small className="soft"> {description}</small> : null}
      </span>
      <input
        type="checkbox"
        role="switch"
        aria-checked={checked}
        className="cb"
        checked={checked}
        disabled={disabled}
        aria-label={label}
        onChange={(e) => onChange(e.target.checked)}
      />
    </label>
  );
}

export function Select({
  value,
  options,
  onChange,
  ariaLabel,
}: {
  value: string;
  options: ReadonlyArray<{ value: string; label: string }>;
  onChange: (value: string) => void;
  ariaLabel: string;
}) {
  return (
    <select
      className="sel"
      data-part="select"
      aria-label={ariaLabel}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      {options.map((opt) => (
        <option key={opt.value} value={opt.value}>
          {opt.label}
        </option>
      ))}
    </select>
  );
}

export function Field({
  value,
  onChange,
  placeholder,
  ariaLabel,
  withSearchIcon = false,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  ariaLabel: string;
  withSearchIcon?: boolean;
}) {
  return (
    <label className="field" data-part="field">
      {withSearchIcon ? <Icon name="search" /> : null}
      <input
        type="text"
        data-part="input"
        aria-label={ariaLabel}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

export function Tooltip({ tip, children }: { tip: string; children: ReactNode }) {
  return (
    <span data-part="tooltip" data-tip={tip} title={tip}>
      {children}
    </span>
  );
}

export interface MenuRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Clamps a floating menu inside the viewport with an 8px margin so edge menus never clip. */
export function clampMenuPosition(
  anchor: MenuRect,
  menuSize: { width: number; height: number },
  viewport: { width: number; height: number },
  margin = 8
): { left: number; top: number } {
  const maxLeft = Math.max(margin, viewport.width - menuSize.width - margin);
  const maxTop = Math.max(margin, viewport.height - menuSize.height - margin);
  const preferredTop =
    anchor.top + anchor.height + menuSize.height + margin > viewport.height
      ? anchor.top - menuSize.height - 4
      : anchor.top + anchor.height + 4;
  return {
    left: Math.min(Math.max(margin, anchor.left), maxLeft),
    top: Math.min(Math.max(margin, preferredTop), maxTop),
  };
}

export interface MenuItem {
  id: string;
  label: string;
  shortcut?: string;
  danger?: boolean;
  onSelect: () => void;
}

/** The key an item prints: a letter (alone or with Option), space, or space with Shift. */
function printedKey(e: KeyboardEvent): string | undefined {
  if (e.metaKey || e.ctrlKey) return undefined;
  if (e.key === ' ' && !e.altKey) return e.shiftKey ? '⇧space' : 'space';
  // Option changes what a letter writes, so there the place of the key counts.
  const letter = e.altKey ? /^Key([A-Z])$/.exec(e.code)?.[1] : e.key;
  return letter && /^[a-z]$/i.test(letter) ? letter.toUpperCase() : undefined;
}

export function Menu({
  open,
  items,
  anchorRect,
  onClose,
}: {
  open: boolean;
  items: readonly MenuItem[];
  anchorRect?: MenuRect;
  onClose: () => void;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [measured, setMeasured] = useState<{ width: number; height: number } | undefined>(
    undefined
  );

  useLayoutEffect(() => {
    if (!open || items.length === 0 || !menuRef.current) return;
    const rect = menuRef.current.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      setMeasured({ width: rect.width, height: rect.height });
    }
  }, [open, items.length]);

  const latest = useRef(items);
  latest.current = items;

  useEffect(() => {
    if (!open) return;
    const el = menuRef.current;
    const buttons = () =>
      Array.from(el?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
    buttons()[0]?.focus();

    const doc = el?.ownerDocument ?? document;
    const onPointerDown = (e: PointerEvent) => {
      if (el && e.target instanceof Node && !el.contains(e.target)) {
        onClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      const list = buttons();
      if (list.length === 0) return;
      const key = printedKey(e);
      if (key) {
        const item = latest.current.find((it) => it.shortcut === key);
        // Another letter goes to the next item that starts with it.
        const starts = list.filter((b) => b.textContent?.toUpperCase().startsWith(key));
        const next =
          starts[starts.indexOf(doc.activeElement as HTMLButtonElement) + 1] ?? starts[0];
        if (!item && !next) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.repeat) return;
        if (item) {
          item.onSelect();
          onClose();
        } else next?.focus();
        return;
      }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      const idx = list.indexOf(doc.activeElement as HTMLButtonElement);
      const next =
        e.key === 'ArrowDown' ? (idx + 1) % list.length : (idx - 1 + list.length) % list.length;
      list[next]?.focus();
    };
    doc.addEventListener('pointerdown', onPointerDown, true);
    doc.addEventListener('keydown', onKeyDown, true);
    return () => {
      doc.removeEventListener('pointerdown', onPointerDown, true);
      doc.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, onClose]);

  if (!open) return null;
  const pos = anchorRect
    ? clampMenuPosition(anchorRect, measured ?? { width: 200, height: items.length * 32 + 10 }, {
        width: typeof window === 'undefined' ? 1024 : window.innerWidth,
        height: typeof window === 'undefined' ? 768 : window.innerHeight,
      })
    : undefined;

  return (
    <div
      ref={menuRef}
      className="pop"
      data-part="menu"
      role="menu"
      style={pos ? { left: `${pos.left}px`, top: `${pos.top}px` } : undefined}
    >
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          role="menuitem"
          data-part="menu-item"
          className={item.danger ? 'menu-item bad' : 'menu-item'}
          onClick={() => {
            item.onSelect();
            onClose();
          }}
        >
          <span>{item.label}</span>
          {item.shortcut ? (
            <kbd className="kbd" data-part="kbd">
              {item.shortcut}
            </kbd>
          ) : null}
        </button>
      ))}
    </div>
  );
}

export function MessageBar({
  message,
  undoLabel = 'Undo',
  onUndo,
  onDismiss,
  learn,
}: {
  message: string;
  /** The key of the button that was pressed, to learn it. */
  learn?: string;
  undoLabel?: string;
  onUndo?: () => void;
  onDismiss?: () => void;
}) {
  return (
    // Whoever shows it has the live region: one made together with its words may stay unsaid.
    <div className="said" data-part="message">
      <span>{message}</span>
      {learn ? (
        <span className="soft">
          Next time, press <kbd>{learn}</kbd>
        </span>
      ) : null}
      <span className="right" />
      {onUndo ? <Button onClick={onUndo}>{undoLabel}</Button> : null}
      {onDismiss ? (
        <button
          type="button"
          className="icon"
          data-part="icon-button"
          aria-label="Dismiss"
          onClick={onDismiss}
        >
          <Icon name="x" />
        </button>
      ) : null}
    </div>
  );
}

export function EmptyState({
  message,
  actionLabel,
  onAction,
}: {
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className="empty" data-part="empty">
      <Icon name="empty" />
      <p>{message}</p>
      {actionLabel && onAction ? <Button onClick={onAction}>{actionLabel}</Button> : null}
    </div>
  );
}

/** A quiet line under something else. */
export const Small = ({ children }: { children: ReactNode }) => (
  <p className="soft small">{children}</p>
);
