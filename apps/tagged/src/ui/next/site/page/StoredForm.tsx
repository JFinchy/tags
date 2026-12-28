import { useState } from 'react';
import { Button } from '../../parts';
import { Screen } from '../../Screen';
import { isBroken, KINDS, type Kind, type StoredItem } from './stored-item';

/** Adds or changes one stored item. `onSave` answers what is wrong, or ''. */
export function StoredForm({
  item,
  cookies,
  onSave,
  onBack,
}: {
  item: StoredItem | undefined;
  /** Whether Tagged may change cookies. */
  cookies: boolean;
  onSave: (to: { type: Kind; key: string; value: string }) => Promise<string>;
  onBack: () => void;
}) {
  const [type, setType] = useState<Kind>(item?.type ?? 'local');
  const [key, setKey] = useState(item?.key ?? '');
  const [value, setValue] = useState(item?.value ?? '');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    // The box turns every line end into one sign: put them back as they were.
    const lines = item?.value.includes('\r\n') ? value.replace(/\r?\n/g, '\r\n') : value;
    const wrong = await onSave({
      type,
      // A key as it was may well start with a space; one that is typed does not.
      key: key === item?.key ? key : key.trim(),
      value: lines,
    });
    setProblem(wrong);
    setBusy(false);
  };
  const title = item ? 'Edit stored item' : 'Add stored item';
  return (
    <Screen title={title} onBack={onBack}>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) void save();
        }}
      >
        <label>
          Type
          <select
            className="sel"
            data-part="select"
            value={type}
            onChange={(e) => setType(e.target.value as Kind)}
          >
            {(Object.keys(KINDS) as Kind[])
              .filter((k) => cookies || k !== 'cookie')
              .map((k) => (
                <option key={k} value={k}>
                  {KINDS[k]}
                </option>
              ))}
          </select>
        </label>
        <label>
          Key
          <input
            className="text"
            data-part="input"
            placeholder="debug_mode"
            autoComplete="off"
            // A page may store something without a name.
            required={item?.key !== ''}
            value={key}
            onChange={(e) => setKey(e.target.value)}
          />
        </label>
        <label>
          Value
          <textarea
            className="text stored-value"
            rows={3}
            autoComplete="off"
            spellCheck={false}
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
        </label>
        {isBroken(value) ? (
          <p className="soft small">This looks like JSON, but it is not complete.</p>
        ) : null}
        {type === 'cookie' ? (
          <p className="soft small">
            {item?.type === 'cookie'
              ? 'Its other settings stay as they are.'
              : 'A new cookie is for this exact site and lasts until Chrome closes.'}
          </p>
        ) : null}
        {problem ? <p role="alert">{problem}</p> : null}
        <div className="line">
          <Button variant="go" type="submit" disabled={busy}>
            {item ? 'Save changes' : 'Add item'}
          </Button>
          <Button onClick={onBack}>Cancel</Button>
        </div>
      </form>
    </Screen>
  );
}
