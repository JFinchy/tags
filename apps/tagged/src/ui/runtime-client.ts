import { browser } from 'wxt/browser';
import type { MessageMap, MessageOp } from '../background/messages';
import { sendMessage } from '../background/send';

/** The extension-page transport. This is deliberately distinct from the web app's HTTP client. */
export interface PaletteTransport {
  send<K extends MessageOp>(op: K, args: MessageMap[K]['args']): Promise<MessageMap[K]['result']>;
}

export function createExtensionTransport(): PaletteTransport {
  return {
    send: (op, args) =>
      sendMessage((message) => browser.runtime.sendMessage(message), op, args as never),
  };
}

let defaultExtensionTransport: PaletteTransport | undefined;

export function getDefaultExtensionTransport(): PaletteTransport {
  defaultExtensionTransport ??= createExtensionTransport();
  return defaultExtensionTransport;
}

/**
 * A short-lived shared cache coalesces StrictMode's double effect setup. Entries are keyed by the
 * transport instance as well as the complete request, so tests and separate mounts never share data.
 */
const inflight = new WeakMap<PaletteTransport, Map<string, Promise<unknown>>>();

export function cachedSend<K extends MessageOp>(
  transport: PaletteTransport,
  op: K,
  args: MessageMap[K]['args'],
  cacheKey: string
): Promise<MessageMap[K]['result']> {
  let requests = inflight.get(transport);
  if (!requests) {
    requests = new Map();
    inflight.set(transport, requests);
  }
  const key = `${op}:${cacheKey}`;
  const existing = requests.get(key);
  if (existing) return existing as Promise<MessageMap[K]['result']>;
  const request = transport.send(op, args);
  requests.set(key, request as Promise<unknown>);
  if (requests.size > 30) requests.delete(requests.keys().next().value as string);
  void request.then(
    () => {
      if (requests.get(key) === request) requests.delete(key);
    },
    () => {
      if (requests.get(key) === request) requests.delete(key);
    }
  );
  return request;
}
