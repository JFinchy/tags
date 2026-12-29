/**
 * A fake OpenAI-compatible model server on a loopback port, for unit and e2e tests. It sends no
 * CORS headers, so an extension only reaches it with the host permission.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';

export type FakeMode =
  | 'ok'
  /** One JSON body, as a server that ignores `stream` sends. */
  | 'plain'
  /** A stream that ends without saying it is finished. */
  | 'unfinished'
  /** A stream that never ends. */
  | 'trickle'
  | 'redirect'
  | 'cut'
  | 'hang'
  | 'huge'
  | 'garbage'
  | number;

export interface Seen {
  method: string;
  path: string;
  headers: http.IncomingHttpHeaders;
  body: string;
}

export interface FakeModelServer {
  /** `http://127.0.0.1:<port>/v1` */
  url: string;
  port: number;
  seen: Seen[];
  mode: FakeMode;
  /** How long a chat request waits before it answers at all, as a cold model does. */
  delayMs: number;
  /**
   * A thinking model: unless asked for `reasoning_effort: "none"`, it spends the whole reply limit
   * on reasoning and answers nothing. `cut-off` gets part of the answer out first.
   */
  thinking: false | 'silent' | 'cut-off';
  /** A server that answers 400 to a request naming `reasoning_effort`. */
  rejectsEffort: boolean;
  /** Ollama without `OLLAMA_ORIGINS`: lists answer (Chrome names no origin on GET), the rest is 403. */
  refusesOrigin: boolean;
  /** The assistant's content for a chat request, by the schema name it asks for. */
  replies: Record<string, unknown>;
  models: string[];
  /** Ollama's native API: entries for /api/tags and /api/show. Null: not an Ollama server. */
  ollama: null | Record<string, { inTags?: boolean; inShow?: boolean }>;
  /** The chat requests among `seen`. */
  chats(): Seen[];
  close(): Promise<void>;
}

export async function startFakeModelServer(): Promise<FakeModelServer> {
  const state = {
    seen: [] as Seen[],
    mode: 'ok' as FakeMode,
    delayMs: 0,
    thinking: false as FakeModelServer['thinking'],
    rejectsEffort: false,
    refusesOrigin: false,
    models: ['fake-small', 'fake-big'],
    ollama: null as FakeModelServer['ollama'],
    replies: {
      tags: { tags: ['from-model'] },
      summary: { summary: 'A fake summary of the page.' },
    } as Record<string, unknown>,
  };
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', async () => {
      state.seen.push({
        method: req.method ?? '',
        path: req.url ?? '',
        headers: req.headers,
        body,
      });
      const json = { 'content-type': 'application/json' };
      const remote = { remote_host: 'https://ollama.com:443', remote_model: 'elsewhere' };
      if (state.refusesOrigin && req.method === 'POST') return void res.writeHead(403).end();
      if (req.url?.startsWith('/api/')) {
        if (!state.ollama) return void res.writeHead(404, json).end('{}');
        const known = state.ollama;
        if (req.url === '/api/tags') {
          const models = state.models.map((name) => ({
            name,
            model: name,
            ...(known[name]?.inTags ? remote : {}),
          }));
          return void res.writeHead(200, json).end(JSON.stringify({ models }));
        }
        const { model } = JSON.parse(body) as { model: string };
        return void res
          .writeHead(200, json)
          .end(JSON.stringify(known[model]?.inShow ? remote : {}));
      }
      if (req.url?.endsWith('/models')) {
        res.writeHead(200, json);
        res.end(JSON.stringify({ data: state.models.map((id) => ({ id })) }));
        return;
      }
      const { mode } = state;
      if (state.delayMs) await new Promise((r) => setTimeout(r, state.delayMs));
      if (mode === 'hang') return;
      if (mode === 'redirect') {
        res.writeHead(302, { location: '/elsewhere' }).end();
        return;
      }
      if (typeof mode === 'number') {
        res.writeHead(mode, json).end('{}');
        return;
      }
      if (mode === 'garbage') return void res.writeHead(200, json).end('not json');
      const request = JSON.parse(body) as {
        reasoning_effort?: string;
        response_format: { json_schema: { name: string } };
      };
      if (state.rejectsEffort && 'reasoning_effort' in request) {
        return void res.writeHead(400, json).end('{"error":"unknown field"}');
      }
      const name = request.response_format.json_schema.name;
      let reply = state.replies[name];
      if (name === 'group_names' && reply === undefined) {
        const user = JSON.parse(JSON.parse(body).messages[1].content) as { groups: unknown[] };
        reply = { names: user.groups.map((_, i) => `Model group ${i + 1}`) };
      }
      const thinks = state.thinking && request.reasoning_effort !== 'none';
      const full = mode === 'huge' ? 'x'.repeat(400_000) : JSON.stringify(reply);
      const content = !thinks ? full : state.thinking === 'cut-off' ? full.slice(0, 9) : '';
      const reasoning = thinks ? '{"tags":["SECRET-REASONING"]}' : undefined;
      const stop = thinks ? 'length' : 'stop';
      if (mode === 'plain') {
        return void res.writeHead(200, json).end(
          JSON.stringify({
            choices: [{ message: { content, reasoning }, finish_reason: stop }],
          })
        );
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const event = (delta: unknown, finish: string | null = null) =>
        `data: ${JSON.stringify({ choices: [{ delta, finish_reason: finish }] })}\n\n`;
      if (mode === 'trickle') {
        const timer = setInterval(() => res.write(event({ content: ' ' })), 50);
        res.on('close', () => clearInterval(timer));
        return;
      }
      // In pieces that cut lines and characters in half.
      const bytes = Buffer.from(
        event({ role: 'assistant' }) +
          (reasoning ? event({ content: '', reasoning }) : '') +
          (content.match(/[\s\S]{1,7}/g) ?? []).map((c) => event({ content: c })).join('')
      );
      const step = mode === 'huge' ? bytes.length : 11;
      for (let i = 0; i < bytes.length; i += step) res.write(bytes.subarray(i, i + step));
      if (mode === 'cut') return void setTimeout(() => res.destroy(), 10);
      if (mode === 'unfinished') return void res.end();
      res.end(`${event({}, stop)}data: [DONE]\n\n`);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  return Object.assign(state, {
    url: `http://127.0.0.1:${port}/v1`,
    port,
    chats: () => state.seen.filter((s) => s.path.endsWith('/chat/completions')),
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  });
}
