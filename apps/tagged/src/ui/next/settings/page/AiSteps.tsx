import { useState } from 'react';
import type { AiServer } from '../../../../domain/ai/settings';
import { LinkButton } from '../../parts';

type System = 'mac' | 'windows' | 'other';
const system = (): System => {
  const name = navigator.userAgent;
  return /Mac/.test(name) ? 'mac' : /Windows/.test(name) ? 'windows' : 'other';
};

/** How Ollama is told to answer Tagged (docs.ollama.com/faq, "additional web origins"). */
export function allowCommand(origin: string, on: System): string {
  if (on === 'mac') return `launchctl setenv OLLAMA_ORIGINS "${origin}"`;
  if (on === 'windows') return `setx OLLAMA_ORIGINS "${origin}"`;
  return `OLLAMA_ORIGINS="${origin}" ollama serve`;
}

/** What to do in the app itself, in order. `connect`: ends with the button below. */
export function AiSteps({
  server,
  origin,
  connect = false,
}: {
  server: Exclude<AiServer, 'off'>;
  origin: string;
  connect?: boolean;
}) {
  const on = system();
  const last = connect ? <li>Press Connect, and allow it when Chrome asks.</li> : null;
  if (server === 'lmstudio') {
    return (
      <ol className="ai-steps">
        <li>Download a model in LM Studio.</li>
        <li>
          Open <b>Developer</b> there and start the server.
        </li>
        {last}
      </ol>
    );
  }
  if (server === 'custom') {
    return (
      <ol className="ai-steps">
        <li>Start the app’s server. It has to be one that works like OpenAI’s.</li>
        <li>Copy its address, which often ends in /v1.</li>
        {last}
      </ol>
    );
  }
  return (
    <ol className="ai-steps">
      <li>
        Install Ollama from <b>ollama.com</b> and add a model, for example:
        <Command text="ollama pull llama3.2" />
      </li>
      <li>
        Let it answer Tagged. {on === 'windows' ? 'In a command prompt' : 'In a terminal'}:
        <Command text={allowCommand(origin, on)} />
        <span className="soft small">
          Do you already use OLLAMA_ORIGINS for something else? Put both in it, with a comma
          between.
          {on === 'mac' ? ' Your Mac forgets this when it restarts, so do it again then.' : ''}
        </span>
      </li>
      {on === 'other' ? null : (
        <li>Quit Ollama and open it again. It only reads that when it starts.</li>
      )}
      {last}
    </ol>
  );
}

function Command({ text }: { text: string }) {
  const [said, setSaid] = useState('');
  const copy = () =>
    navigator.clipboard.writeText(text).then(
      () => setSaid('Copied'),
      () => setSaid('Could not copy. Select it instead.')
    );
  return (
    <span className="ai-command">
      <code>{text}</code>
      <LinkButton of={text} onClick={() => void copy()}>
        Copy
      </LinkButton>
      <output className="soft small">{said}</output>
    </span>
  );
}
