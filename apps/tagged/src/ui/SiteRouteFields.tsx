/** "Open in" and "Home URL" of a site rule (§7.10). */

export interface RouteDraft {
  openMode: '' | 'anywhere' | 'group' | 'window';
  openGroup: string;
  homeUrl: string;
}

export const EMPTY_ROUTE: RouteDraft = { openMode: '', openGroup: '', homeUrl: '' };

export function routeDraftOf(rule: { openIn?: string; homeUrl?: string }): RouteDraft {
  const openIn = rule.openIn ?? '';
  const group = openIn.startsWith('group:') ? openIn.slice('group:'.length) : '';
  return {
    openMode: group ? 'group' : (openIn as RouteDraft['openMode']),
    openGroup: group,
    homeUrl: rule.homeUrl ?? '',
  };
}

export function routeFieldsOf(d: RouteDraft): { openIn?: string; homeUrl?: string } {
  const name = d.openGroup.trim().replace(/^@/, '').trim();
  const openIn = d.openMode === 'group' ? (name ? `group:${name}` : '') : d.openMode;
  return {
    ...(openIn ? { openIn } : {}),
    ...(d.homeUrl.trim() ? { homeUrl: d.homeUrl.trim() } : {}),
  };
}

export function SiteRouteFields({
  draft,
  set,
}: {
  draft: RouteDraft;
  set: <K extends keyof RouteDraft>(key: K, value: RouteDraft[K]) => void;
}) {
  return (
    <>
      <label className="grid gap-1 text-sm">
        Open in
        <select
          className="select select-sm select-bordered"
          value={draft.openMode}
          onChange={(e) => set('openMode', e.target.value as RouteDraft['openMode'])}
        >
          <option value="">Not set</option>
          <option value="anywhere">Wherever it opens</option>
          <option value="group">A tab group</option>
          <option value="window">Its own window</option>
        </select>
        <span className="text-xs opacity-70">
          Moves new tabs only, never one already open, pinned, restored or moved by you.
        </span>
      </label>
      {draft.openMode === 'group' ? (
        <label className="grid gap-1 text-sm">
          Group name
          <input
            className="input input-sm input-bordered"
            value={draft.openGroup}
            onChange={(e) => set('openGroup', e.target.value)}
            placeholder="work"
          />
        </label>
      ) : null}
      <label className="grid gap-1 text-sm">
        Home URL (optional)
        <input
          className="input input-sm input-bordered"
          value={draft.homeUrl}
          onChange={(e) => set('homeUrl', e.target.value)}
          placeholder="/inbox"
        />
        <span className="text-xs opacity-70">
          A path on this site. A pinned tab gets "Back to home" in the palette.
        </span>
      </label>
    </>
  );
}
