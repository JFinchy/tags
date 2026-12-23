import type { WorkProvider } from '@tag-manager/url';
import type { WorkChip } from '../domain/work/chip';

/** Text marks, not brand logos: enough to tell providers apart at a glance. */
const MARKS: Record<WorkProvider, { mark: string; name: string }> = {
  github: { mark: 'GH', name: 'GitHub' },
  gitlab: { mark: 'GL', name: 'GitLab' },
  bitbucket: { mark: 'BB', name: 'Bitbucket' },
  jira: { mark: 'JI', name: 'Jira' },
  linear: { mark: 'LN', name: 'Linear' },
  shortcut: { mark: 'SC', name: 'Shortcut' },
  asana: { mark: 'AS', name: 'Asana' },
  sentry: { mark: 'SE', name: 'Sentry' },
  vercel: { mark: '▲', name: 'Vercel' },
  netlify: { mark: 'NE', name: 'Netlify' },
  custom: { mark: '#', name: 'Ticket' },
};

// Classes the stylesheet already has: its size is capped by the manifest test.
const TONES = {
  good: 'badge-soft',
  bad: 'badge-soft badge-warning',
  done: 'badge-soft badge-info',
  muted: 'badge-ghost opacity-60',
};

/** `GH PR #482 · tags  Fix stash journal [files]` in place of the long tab title (§7.17). */
export function WorkTitle({ work }: { work: WorkChip }) {
  const { mark, name } = MARKS[work.provider];
  return (
    <>
      <span className="badge badge-xs badge-ghost" data-provider={work.provider} title={name}>
        {mark}
      </span>
      <span data-testid="work-chip">{work.label}</span>
      {work.sub ? <span className="badge badge-xs badge-ghost ml-1">{work.sub}</span> : null}
      {work.live ? (
        <span
          className={`badge badge-xs ml-1 ${TONES[work.live.tone]}`}
          data-testid="work-live"
          data-stale={work.live.stale}
        >
          {work.live.text}
        </span>
      ) : null}
      {work.title ? <span className="ml-1 opacity-60">{work.title}</span> : null}
    </>
  );
}
