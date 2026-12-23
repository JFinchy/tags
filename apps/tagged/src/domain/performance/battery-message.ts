/**
 * The one message the offscreen page sends the worker. `entrypoints/offscreen/main.ts` has no
 * imports (so it loads no shared chunk) and repeats `BATTERY_MESSAGE_TYPE`; a test keeps them equal.
 */
export const BATTERY_MESSAGE_TYPE = 'tagged-battery';

export interface BatteryMessage {
  supported: boolean;
  level?: number;
  charging?: boolean;
}

/** Validates the page's payload; undefined for anything that is not exactly the documented shape. */
export function parseBatteryMessage(raw: unknown): BatteryMessage | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const m = raw as Record<string, unknown>;
  if (m.type !== BATTERY_MESSAGE_TYPE || typeof m.supported !== 'boolean') return undefined;
  for (const k of Object.keys(m)) {
    if (!['type', 'supported', 'level', 'charging'].includes(k)) return undefined;
  }
  if (!m.supported) return { supported: false };
  if (typeof m.level !== 'number' || !Number.isFinite(m.level) || m.level < 0 || m.level > 1) {
    return undefined;
  }
  if (typeof m.charging !== 'boolean') return undefined;
  return { supported: true, level: m.level, charging: m.charging };
}

export interface OffscreenSenderLike {
  id?: string;
  url?: string;
  origin?: string;
  frameId?: number;
  tab?: unknown;
}

/**
 * Only OUR offscreen page: this extension's id and that page's exact URL, so not a web page,
 * another extension, or our other pages. Real Chrome gives an offscreen document's messages no
 * `frameId` at all.
 */
export function isOffscreenSender(
  sender: OffscreenSenderLike | undefined,
  policy: { extensionId: string; origin: string }
): boolean {
  if (!sender || sender.id !== policy.extensionId) return false;
  if (sender.url !== `${policy.origin}/offscreen.html`) return false;
  if (sender.frameId !== undefined && sender.frameId !== 0) return false;
  return sender.tab === undefined || sender.tab === null;
}
