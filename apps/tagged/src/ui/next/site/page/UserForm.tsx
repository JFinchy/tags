import { useState } from 'react';
import type { MessageMap, ProfileView } from '../../../../background/messages';
import { whereFrom, whereText } from '../../../../domain/dev/where';
import { MAX_ABOUT } from '../../../../domain/text-fields';
import { Button, LinkButton } from '../../parts';
import { Screen } from '../../Screen';

export type UserInput = MessageMap['dev.profiles.save']['args'];
type Cookie = ProfileView['cookies'][number];
interface Row {
  id: number;
  type: 'local' | 'cookie';
  key: string;
  /** What was typed; for a stored value nobody typed over, ''. */
  value: string;
  /** Its name as stored: the value is kept while this is blank and the name is the same. */
  stored?: string;
  storedType?: 'local' | 'cookie';
  /** Only what was set: the rest is the browser's usual. */
  flags: Omit<Cookie, 'name'>;
}
/** A form to start from: nothing, a stored test user, or what a page has now. */
export interface Draft {
  user?: ProfileView;
  where: string;
  now?: Pick<MessageMap['users.readNow']['result'], 'localStorage' | 'cookies' | 'left'>;
}

const BESIDE = { display: 'flex', alignItems: 'center', gap: 6 };
let next = 0;
const row = (more: Partial<Row> = {}): Row => {
  next += 1;
  return { id: next, type: 'local', key: '', value: '', flags: {}, ...more };
};
function rowsOf({ user, now }: Draft): Row[] {
  if (user) {
    return [
      ...user.localStorage.map((key) => row({ key, stored: key, storedType: 'local' })),
      ...user.cookies.map(({ name, ...flags }) =>
        row({ type: 'cookie', key: name, stored: name, storedType: 'cookie', flags })
      ),
    ];
  }
  if (!now) return [row()];
  return [
    ...Object.entries(now.localStorage).map(([key, value]) => row({ key, value })),
    ...now.cookies.map(({ name, value, ...flags }) =>
      row({ type: 'cookie', key: name, value, flags })
    ),
  ];
}
const isUntyped = (r: Row) => r.stored !== undefined && r.value === '';
const isKept = (r: Row) => isUntyped(r) && r.key.trim() === r.stored && r.type === r.storedType;

/** Adds or edits a test user. Stored values are never shown here; blank keeps them. */
export function UserForm({
  draft,
  onSave,
  onBack,
}: {
  draft: Draft;
  /** Called inside the click, so that Chrome can ask. Answers what is wrong, or ''. */
  onSave: (input: UserInput) => Promise<string>;
  onBack: () => void;
}) {
  const { user, now } = draft;
  const text = user ? whereText(user) : draft.where;
  const [name, setName] = useState(user?.name ?? '');
  const [about, setAbout] = useState(user?.about ?? '');
  const [where, setWhere] = useState(text);
  const [rows, setRows] = useState(() => rowsOf(draft));
  const [auto, setAuto] = useState(user?.auto === true);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);

  // Some addresses made before cannot be written this way: untouched, they stay as they are.
  const at = user && where === text ? { pattern: user.pattern, port: user.port } : whereFrom(where);
  const https = at?.pattern.startsWith('https:') === true;
  const filled = rows.filter((r) => r.key.trim());
  const set = (id: number, change: Partial<Row>) =>
    setRows((all) => all.map((r) => (r.id === id ? { ...r, ...change } : r)));
  const flag = (r: Row, change: Partial<Row['flags']>) => {
    const flags = Object.entries({ ...r.flags, ...change }).filter(([, v]) => v !== undefined);
    set(r.id, { flags: Object.fromEntries(flags) });
  };

  const wrong = (): string => {
    if (!at) return 'That address cannot be used. Try localhost:3000 or staging.example.com.';
    if (auto && !https && at.port === undefined) {
      return 'To apply by itself it needs the exact port, such as localhost:3000.';
    }
    const twice = filled.find((r, i) =>
      filled.some((x, j) => j < i && x.type === r.type && x.key.trim() === r.key.trim())
    );
    if (twice) return `“${twice.key.trim()}” is there twice.`;
    // The worker keeps a value by its name and kind: under another, it would be saved empty.
    const lost = filled.find((r) => isUntyped(r) && !isKept(r));
    if (lost) {
      return `“${lost.stored}” was changed to another key or type, so type the value of “${lost.key.trim()}” again.`;
    }
    const loose = rows.find((r) => !r.key.trim() && r.value);
    return loose ? 'One of the values has no key.' : '';
  };

  const save = () => {
    const bad = wrong();
    setProblem(bad);
    if (bad || !at) return;
    const local = filled.filter((r) => r.type === 'local');
    const cookies = filled.filter((r) => r.type === 'cookie');
    setBusy(true);
    void onSave({
      ...(user ? { id: user.id } : {}),
      name: name.trim(),
      about: about.trim(),
      auto,
      pattern: at.pattern,
      ...(at.port === undefined ? {} : { port: at.port }),
      ...(local.length
        ? {
            localStorage: Object.fromEntries(
              local.map((r) => [r.key.trim(), isKept(r) ? null : r.value])
            ),
          }
        : {}),
      ...(cookies.length
        ? {
            cookies: cookies.map((r) => ({
              ...r.flags,
              name: r.key.trim(),
              ...(isKept(r) ? {} : { value: r.value }),
            })),
          }
        : {}),
    }).then((said) => {
      setProblem(said);
      setBusy(false);
    });
  };

  return (
    <Screen title={user ? 'Edit test user' : 'New test user'} onBack={onBack}>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <label>
          Name
          <input
            className="text"
            data-part="input"
            value={name}
            maxLength={64}
            placeholder="Admin user"
            required
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label>
          What it is for
          <input
            className="text"
            data-part="input"
            value={about}
            maxLength={MAX_ABOUT}
            placeholder="Admin with debugging on"
            onChange={(e) => setAbout(e.target.value)}
          />
        </label>
        <label>
          Where it works
          <input
            className="text"
            data-part="input"
            value={where}
            placeholder="localhost:3000/admin"
            required
            onChange={(e) => setWhere(e.target.value)}
          />
        </label>
        {now?.left.length ? (
          <p className="soft small">
            Left out, because it is too large, too much or there twice: {now.left.join(', ')}
          </p>
        ) : null}
        <fieldset className="plain">
          <legend>Values to store</legend>
          {rows.map((r, i) => {
            const n = i + 1;
            return (
              <div className="plain" key={r.id}>
                <div className="line">
                  <select
                    className="sel"
                    data-part="select"
                    aria-label={`Type ${n}`}
                    value={r.type}
                    onChange={(e) => set(r.id, { type: e.target.value as Row['type'] })}
                  >
                    <option value="local">localStorage</option>
                    <option value="cookie">Cookie</option>
                  </select>
                  <input
                    className="text short"
                    data-part="input"
                    aria-label={`Key ${n}`}
                    placeholder="key"
                    value={r.key}
                    onChange={(e) => set(r.id, { key: e.target.value })}
                  />
                  <input
                    className="text short"
                    data-part="input"
                    type={now || r.stored !== undefined ? 'password' : 'text'}
                    autoComplete="off"
                    aria-label={`Value ${n}`}
                    placeholder={r.stored === undefined ? 'value' : 'Saved. Type to replace it'}
                    value={r.value}
                    onChange={(e) => set(r.id, { value: e.target.value })}
                  />
                  <LinkButton
                    aria-label={`Remove value ${n}`}
                    onClick={() => setRows(rows.filter((x) => x.id !== r.id))}
                  >
                    Remove
                  </LinkButton>
                </div>
                {r.type === 'cookie' ? (
                  <div className="line small">
                    <label style={BESIDE}>
                      <input
                        type="checkbox"
                        className="cb"
                        checked={r.flags.secure ?? https}
                        onChange={(e) => flag(r, { secure: e.target.checked })}
                      />
                      Secure
                    </label>
                    <label style={BESIDE}>
                      <input
                        type="checkbox"
                        className="cb"
                        checked={r.flags.httpOnly ?? true}
                        onChange={(e) => flag(r, { httpOnly: e.target.checked })}
                      />
                      HttpOnly
                    </label>
                    <select
                      className="sel"
                      data-part="select"
                      aria-label={`SameSite ${n}`}
                      value={r.flags.sameSite ?? ''}
                      onChange={(e) =>
                        flag(r, { sameSite: (e.target.value || undefined) as Cookie['sameSite'] })
                      }
                    >
                      <option value="">SameSite: not set</option>
                      <option value="lax">Lax</option>
                      <option value="strict">Strict</option>
                      <option value="no_restriction">None</option>
                    </select>
                    <input
                      className="text"
                      data-part="input"
                      style={{ width: 90 }}
                      aria-label={`Path ${n}`}
                      placeholder="Path, /"
                      value={r.flags.path ?? ''}
                      onChange={(e) => flag(r, { path: e.target.value || undefined })}
                    />
                    <input
                      className="text"
                      data-part="input"
                      style={{ width: 120 }}
                      type="number"
                      min={1}
                      max={400}
                      step="any"
                      aria-label={`Days ${n}`}
                      placeholder="Days, or empty"
                      value={r.flags.expiresInDays ?? ''}
                      onChange={(e) =>
                        flag(r, {
                          expiresInDays: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </div>
                ) : null}
              </div>
            );
          })}
          <LinkButton onClick={() => setRows([...rows, row()])}>Add value</LinkButton>
        </fieldset>
        {at?.port !== undefined && filled.some((r) => r.type === 'cookie') ? (
          <p className="soft small">
            Cookies ignore ports: one set here is sent to every port of this address.
          </p>
        ) : null}
        <label className="tick start">
          <span>
            <b>Apply by itself when a matching page opens</b>
            <small>
              Only on this exact address and port. Never on private sites or in private windows.
            </small>
          </span>
          <input
            type="checkbox"
            className="cb"
            checked={auto}
            onChange={(e) => setAuto(e.target.checked)}
          />
        </label>
        {problem ? <p role="alert">{problem}</p> : null}
        <div className="line">
          <Button variant="go" type="submit" disabled={busy}>
            {user ? 'Save changes' : 'Make test user'}
          </Button>
          <Button onClick={onBack}>Cancel</Button>
        </div>
      </form>
    </Screen>
  );
}
