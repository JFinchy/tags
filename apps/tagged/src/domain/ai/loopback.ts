/**
 * The only addresses Tagged will ever send anything to: plain http on this computer. The check is
 * on the PARSED URL, and requests are built from the parsed parts, so nothing that merely looks
 * local (`localhost.evil.com`, `localhost@evil.com`) gets through. `[::1]` is refused: no optional
 * permission pattern in the manifest covers it.
 */
const HOSTS = new Set(['localhost', '127.0.0.1']);

export interface LocalAddress {
  /** `http://localhost:11434/v1`, with no trailing slash. */
  base: string;
  /** The optional host permission this address needs. */
  origin: string;
}

export function parseLocalUrl(input: string): LocalAddress | undefined {
  if (typeof input !== 'string' || input.length > 300) return undefined;
  let u: URL;
  try {
    u = new URL(input.trim());
  } catch {
    return undefined;
  }
  if (u.protocol !== 'http:' || !HOSTS.has(u.hostname)) return undefined;
  if (u.username || u.password || u.search || u.hash) return undefined;
  const path = u.pathname.replace(/\/+$/, '') || '/v1';
  return { base: `http://${u.host}${path}`, origin: `http://${u.hostname}/*` };
}
