import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { HISTORY_CHANGE_AUDIT } from './audit';

it('something in the worker records every kind the audit promises', () => {
  const dir = fileURLToPath(new URL('../../background', import.meta.url));
  const extraFiles = ['../workspaces/switch.ts', '../day/end.ts', '../presenting/put-away.ts'].map(
    (f) => fileURLToPath(new URL(f, import.meta.url))
  );
  const source = [
    ...readdirSync(dir)
      .filter((f) => f.endsWith('.ts') && !f.includes('.test.'))
      .map((f) => readFileSync(`${dir}/${f}`, 'utf8')),
    ...extraFiles.map((f) => readFileSync(f, 'utf8')),
  ].join('\n');
  const promised = Object.values(HISTORY_CHANGE_AUDIT).flatMap((entry) =>
    'historyKind' in entry ? [entry.historyKind] : []
  );
  const missing = [...new Set(promised)].filter(
    (kind) => !new RegExp(`\\bkind: [^,]*'${kind}'`).test(source)
  );
  expect(missing).toEqual([]);
});
