/** A test user's address as people type it (`localhost:3000/admin`), and as it is stored. */
import { validateProfilePattern } from './profiles';

export interface Where {
  /** Chrome match pattern, no port. */
  pattern: string;
  /** Absent: any port. */
  port?: number;
}

const LOCAL = /^(localhost|127\.0\.0\.1)(?=[:/]|$)/i;

/** `localhost:3000/admin` covers that page and everything under it. Undefined when it cannot be used. */
export function whereFrom(typed: string): Where | undefined {
  const text = typed.trim();
  if (!text || /\s/.test(text)) return undefined;
  try {
    const u = new URL(
      text.includes('://') ? text : `${LOCAL.test(text) ? 'http' : 'https'}://${text}`
    );
    if (u.username || u.password || u.hostname.includes('*')) return undefined;
    const path = u.pathname.endsWith('*') ? u.pathname : `${u.pathname}*`;
    const pattern = `${u.protocol}//${u.hostname}${path}`;
    validateProfilePattern(pattern);
    // `new URL` drops the usual port, which was still typed.
    const usual = /^(?:[a-z]+:\/\/)?[^/]+:(80|443)(?:\/|$)/i.exec(text)?.[1];
    const port = Number(u.port || usual || 0);
    return { pattern, ...(port ? { port } : {}) };
  } catch {
    return undefined;
  }
}

/** The shortest text that says the same. Compare with it before saving: some patterns have no such text. */
export function whereText({ pattern, port }: Where): string {
  const [, scheme, host, path] = /^(https?):\/\/([^/]+)(\/.*)$/.exec(pattern) ?? [];
  if (!host || path === undefined) return pattern;
  const shown = path === '/*' ? '' : path.replace(/\*$/, '');
  const usual = (scheme === 'http') === LOCAL.test(host);
  return `${usual ? '' : `${scheme}://`}${host}${port === undefined ? '' : `:${port}`}${shown}`;
}
