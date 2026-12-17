/**
 * Confirmation tokens for prompts that need a second Enter ("Close 12 tabs?", "Restore 40 tabs?").
 * A token names what was asked (`base`) and when, and is good for 60 seconds: an old prompt left on
 * screen cannot be confirmed by a later, absent-minded Enter.
 */

export const CONFIRM_TOKEN_TTL_MS = 60_000;

export const issueConfirmToken = (base: string, now: number): string => `${base}@${now}`;

export function confirmTokenValid(token: string | undefined, base: string, now: number): boolean {
  if (token === undefined) return false;
  const at = token.lastIndexOf('@');
  if (at < 0 || token.slice(0, at) !== base) return false;
  const issued = Number(token.slice(at + 1));
  return Number.isFinite(issued) && Math.abs(now - issued) <= CONFIRM_TOKEN_TTL_MS;
}
