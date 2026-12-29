import type { AiProblem } from '../domain/ai/local';

const PROBLEM: Record<AiProblem, string> = {
  off: 'No model is chosen.',
  'cloud-model': "That model runs on someone else's computer, so Tagged will not use it.",
  'no-model': 'The chosen model is not on the server.',
  reconnect: 'Reconnect local AI in Settings: access to this computer was removed.',
  unreachable: 'The local AI server did not answer. Is it running?',
  timeout: 'The model took too long.',
  cancelled: 'Cancelled.',
  'forbidden-origin':
    'The AI app is running but refused Tagged. Allow Tagged as shown in the AI settings. Quit it and open it again if you already have: it only reads that when it starts.',
  unauthorized: 'The server refused the API key.',
  redirect: 'The server tried to redirect, so Tagged stopped.',
  'too-large': 'The reply was too large.',
  thinking: 'This model used its whole answer on thinking. Try another model.',
  'bad-reply': 'The model reply could not be used.',
};

export const problemText = (problem: AiProblem): string => PROBLEM[problem];

/** Where a result came from, said beside every one. */
export function sourceText(source?: string, model?: string): string {
  if (source === 'local') return `From ${model} on this computer`;
  return source === 'builtin' ? "From Chrome's built-in AI" : 'Suggested without AI';
}
