/**
 * The one chat request, its answer, and the retry between them. No runtime imports, so that
 * `scripts/check-local-ai.mjs` asks exactly as the extension does.
 */
import type { AiTask } from './tasks';

/**
 * Thinking is turned off: a thinking model otherwise spends the whole reply limit on reasoning.
 * Ollama documents `reasoning_effort: "none"`; LM Studio accepts the field from 0.4.8.
 */
export function chatBody(
  model: string,
  task: AiTask<unknown>,
  { stream, noThinking }: { stream: boolean; noThinking: boolean }
) {
  return {
    model,
    messages: [
      { role: 'system', content: task.system },
      { role: 'user', content: task.user },
    ],
    temperature: 0,
    stream,
    max_tokens: task.maxTokens,
    ...(noThinking ? { reasoning_effort: 'none' } : {}),
    response_format: {
      type: 'json_schema',
      json_schema: { name: task.name, strict: true, schema: task.schema },
    },
  };
}

/**
 * Sends the request. A server that answers 400 is asked once more without `reasoning_effort`; if
 * that works, `plain` remembers `key` so the field is not sent to it again.
 */
export async function askWithoutThinking<R>(
  post: (noThinking: boolean) => Promise<R>,
  isBadRequest: (error: unknown) => boolean,
  plain: Set<string>,
  key: string
): Promise<R> {
  if (plain.has(key)) return post(false);
  try {
    return await post(true);
  } catch (error) {
    if (!isBadRequest(error)) throw error;
    const reply = await post(false);
    plain.add(key);
    return reply;
  }
}

/** The answer's text, and whether the reply limit cut it off. Reasoning is never read. */
export function answerOf(reply: unknown): { content: unknown; cutOff: boolean } {
  const choice = (
    reply as {
      choices?: Array<{ message?: { content?: unknown }; finish_reason?: unknown }>;
    } | null
  )?.choices?.[0];
  return { content: choice?.message?.content, cutOff: choice?.finish_reason === 'length' };
}
