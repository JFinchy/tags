import { ArrowPathIcon, Cog6ToothIcon, TrashIcon, XMarkIcon } from '@heroicons/react/24/outline';
import { timeAgo } from '@tag-manager/core';
import { Button, Card, Switch } from '@tag-manager/ui';
import type { UrlMatchStrategy } from '@tag-manager/url';
import React, { useCallback, useEffect, useState } from 'react';
import browser from 'webextension-polyfill';
import {
  type DuplicateGroup,
  NoTwinsService,
  type NoTwinsState,
} from '@/services/no-twins-messaging';
import { ruleForUrl, rulePatternForUrl } from '@/services/popup-rule';
import { ThemeToggle } from './theme-toggle';

export function PopupApp() {
  const [state, setState] = useState<NoTwinsState | null>(null);
  const [duplicates, setDuplicates] = useState<DuplicateGroup[]>([]);
  const [currentUrl, setCurrentUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const currentHost = currentUrl ? rulePatternForUrl(currentUrl) : null;

  const refresh = useCallback(async () => {
    const [stateResult, duplicatesResult, activeTabs] = await Promise.all([
      NoTwinsService.getState(),
      NoTwinsService.getDuplicates(),
      browser.tabs.query({ active: true, currentWindow: true }),
    ]);
    if (stateResult.success && stateResult.data) setState(stateResult.data);
    if (duplicatesResult.success && duplicatesResult.data) setDuplicates(duplicatesResult.data);
    const activeUrl = activeTabs[0]?.url;
    setCurrentUrl(activeUrl?.startsWith('http') ? activeUrl : null);
    setLoading(false);
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const toggleEnabled = async () => {
    if (!state) return;
    const result = await NoTwinsService.updateSettings({ enabled: !state.settings.enabled });
    if (result.success && result.data) setState((s) => (s ? { ...s, settings: result.data! } : s));
  };

  const toggleScope = async () => {
    if (!state) return;
    const scope = state.settings.scope === 'all-windows' ? 'current-window' : 'all-windows';
    const result = await NoTwinsService.updateSettings({ scope });
    if (result.success && result.data) setState((s) => (s ? { ...s, settings: result.data! } : s));
  };

  const toggleAllSitesDefault = async () => {
    if (!state) return;
    const scopeMode = state.settings.scopeMode === 'all-sites' ? 'listed-sites-only' : 'all-sites';
    const result = await NoTwinsService.updateSettings({ scopeMode });
    if (result.success && result.data) setState((s) => (s ? { ...s, settings: result.data! } : s));
  };

  /**
   * Creates or updates the current domain's rule. Only the fields passed in
   * `patch` change — anything else (prevent/allow, match strategy) is
   * carried over from the existing rule, or from today's effective default
   * if there's no rule yet, so touching one toggle never silently changes
   * another.
   */
  const upsertDomainRule = async (patch: {
    preventDuplicates?: boolean;
    matchStrategy?: Partial<UrlMatchStrategy>;
  }) => {
    if (!state || !currentUrl || !currentHost) return;
    // The rule that actually applies to this tab (longest match), which may
    // be a broader rule such as "example.com" for a subdomain.
    const existing = ruleForUrl(state.settings.rules, currentUrl);
    const baseStrategy = existing?.matchStrategy ?? state.settings.defaultMatchStrategy;
    const basePrevented = existing
      ? existing.preventDuplicates
      : state.settings.scopeMode === 'all-sites';

    if (existing) {
      await NoTwinsService.updateRule(existing.id, {
        preventDuplicates: patch.preventDuplicates ?? basePrevented,
        matchStrategy: patch.matchStrategy
          ? { ...baseStrategy, ...patch.matchStrategy }
          : baseStrategy,
      });
    } else {
      await NoTwinsService.addRule({
        pattern: currentHost,
        preventDuplicates: patch.preventDuplicates ?? basePrevented,
        matchStrategy: patch.matchStrategy
          ? { ...baseStrategy, ...patch.matchStrategy }
          : undefined,
      });
    }
    await refresh();
  };

  const closeTab = async (tabId: number) => {
    await NoTwinsService.closeTab(tabId);
    await refresh();
  };

  const clearAllDuplicates = async () => {
    for (const group of duplicates) {
      const keep = group.tabs.find((t) => t.active) ?? group.tabs[0];
      const toClose = group.tabs.filter((t) => t.id !== keep.id);
      await Promise.all(toClose.map((t) => NoTwinsService.closeTab(t.id)));
    }
    await refresh();
  };

  const clearActivity = async () => {
    await NoTwinsService.clearActivity();
    await refresh();
  };

  const openOptions = () => browser.runtime.openOptionsPage();

  if (loading || !state) {
    return (
      <div className="w-[380px] h-[520px] flex items-center justify-center bg-base-100">
        <span className="loading loading-spinner loading-md" />
      </div>
    );
  }

  const { settings, stats, activity, openTabCount } = state;
  const domainRule = ruleForUrl(settings.rules, currentUrl);
  const isSitePrevented = domainRule
    ? domainRule.preventDuplicates
    : settings.scopeMode === 'all-sites';
  const effectiveStrategy = domainRule?.matchStrategy ?? settings.defaultMatchStrategy;
  const togglePrevented = () => upsertDomainRule({ preventDuplicates: !isSitePrevented });
  const toggleIgnorePath = () =>
    upsertDomainRule({ matchStrategy: { ignorePath: !effectiveStrategy.ignorePath } });
  const toggleIgnoreQueryString = () =>
    upsertDomainRule({
      matchStrategy: { ignoreQueryString: !effectiveStrategy.ignoreQueryString },
    });
  const allSitesHelperText =
    settings.scopeMode === 'all-sites'
      ? 'Prevented everywhere, except sites you turn off below.'
      : 'Only prevented on sites you turn on below — off everywhere else.';

  return (
    <div className="w-[380px] h-[520px] bg-base-100 flex flex-col overflow-hidden">
      <div className="p-4 border-b border-base-300 flex items-start justify-between">
        <div className="flex items-start gap-2.5">
          <img src={browser.runtime.getURL('icon-48.png')} alt="" className="w-9 h-9 shrink-0" />
          <div>
            <h1 className="text-lg font-bold text-base-content leading-tight">No Twins</h1>
            <p className="text-xs font-medium text-base-content/70">Prevent duplicate tabs</p>
            <p className="text-xs text-base-content/50">{openTabCount} tabs open</p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <ThemeToggle />
          <button
            type="button"
            onClick={openOptions}
            className="btn btn-ghost btn-circle btn-sm"
            title="Settings"
          >
            <Cog6ToothIcon className="w-5 h-5" />
          </button>
        </div>
      </div>

      <div className="p-4 space-y-3 border-b border-base-300">
        <div className="flex items-center justify-between">
          <span className="text-sm font-medium">Prevent duplicate tabs</span>
          <Switch checked={settings.enabled} onChange={toggleEnabled} color="primary" />
        </div>
        <div className="flex items-center justify-between">
          <span className="text-sm text-base-content/70">
            {settings.scope === 'all-windows' ? 'All windows' : 'This window only'}
          </span>
          <Button size="xs" buttonStyle="outline" onClick={toggleScope}>
            Switch
          </Button>
        </div>

        <div className="border-t border-base-300 pt-3 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-sm">All sites by default</span>
            <Switch
              checked={settings.scopeMode === 'all-sites'}
              onChange={toggleAllSitesDefault}
              color="primary"
              size="sm"
            />
          </div>
          <p className="text-xs text-base-content/50 leading-snug">{allSitesHelperText}</p>

          {currentHost && (
            <>
              <div className="flex items-center justify-between pt-1">
                <span className="text-sm">
                  Prevent on{' '}
                  <span className="font-medium">{domainRule?.pattern ?? currentHost}</span>
                </span>
                <Switch
                  checked={isSitePrevented}
                  onChange={togglePrevented}
                  color="primary"
                  size="sm"
                />
              </div>

              <div
                className={`space-y-1.5 pl-2 border-l-2 border-base-300 ${isSitePrevented ? '' : 'opacity-40'}`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs text-base-content/70">
                    Treat different pages here as duplicates
                  </span>
                  <Switch
                    checked={effectiveStrategy.ignorePath}
                    onChange={toggleIgnorePath}
                    disabled={!isSitePrevented}
                    color="primary"
                    size="xs"
                  />
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-xs text-base-content/70">
                    Treat different searches here as duplicates
                  </span>
                  <Switch
                    checked={effectiveStrategy.ignoreQueryString}
                    onChange={toggleIgnoreQueryString}
                    disabled={!isSitePrevented}
                    color="primary"
                    size="xs"
                  />
                </div>
                <p className="text-xs text-base-content/40 leading-snug">
                  {effectiveStrategy.ignorePath
                    ? 'Any page on this site counts as a duplicate of any other.'
                    : effectiveStrategy.ignoreQueryString
                      ? 'Same path, different search/query — still counts as a duplicate.'
                      : 'Different paths or query strings count as different pages.'}
                </p>
              </div>
            </>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto">
        <div className="p-4 space-y-2">
          <div className="flex items-center justify-between mb-1">
            <h2 className="text-sm font-semibold">Duplicates open now</h2>
            <div className="flex items-center gap-1">
              {duplicates.length > 0 && (
                <Button size="xs" buttonStyle="outline" onClick={clearAllDuplicates}>
                  Clear all
                </Button>
              )}
              <button
                type="button"
                onClick={refresh}
                className="btn btn-ghost btn-xs btn-circle"
                title="Rescan"
              >
                <ArrowPathIcon className="w-4 h-4" />
              </button>
            </div>
          </div>

          {duplicates.length === 0 ? (
            <p className="text-sm text-base-content/50 py-4 text-center">
              No duplicates right now 🎉
            </p>
          ) : (
            duplicates.map((group) => (
              <Card key={group.key} variant="bordered" className="p-2">
                {group.tabs.map((tab) => (
                  <div key={tab.id} className="flex items-center gap-2 py-1">
                    {tab.favIconUrl ? (
                      <img src={tab.favIconUrl} className="w-4 h-4 shrink-0" alt="" />
                    ) : (
                      <span className="w-4 h-4 shrink-0" />
                    )}
                    <span className="text-xs truncate flex-1" title={tab.url}>
                      {tab.title || tab.url}
                    </span>
                    <button
                      type="button"
                      onClick={() => closeTab(tab.id)}
                      className="btn btn-ghost btn-xs btn-circle"
                      title="Close tab"
                    >
                      <XMarkIcon className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </Card>
            ))
          )}
        </div>

        <div className="p-4 border-t border-base-300 space-y-2">
          <div className="flex items-center justify-between mb-1">
            <h2 className="text-sm font-semibold">
              Recent activity{' '}
              <span className="text-base-content/40 font-normal">
                · {stats.duplicatesPrevented} total
              </span>
            </h2>
            {activity.length > 0 && (
              <button
                type="button"
                onClick={clearActivity}
                className="btn btn-ghost btn-xs btn-circle"
                title="Clear log"
              >
                <TrashIcon className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {activity.length === 0 ? (
            <p className="text-xs text-base-content/50 py-2 text-center">Nothing closed yet.</p>
          ) : (
            <ul className="space-y-1.5">
              {activity.map((entry) => (
                <li key={entry.id} className="flex items-center gap-2 text-xs">
                  <span className="w-1.5 h-1.5 rounded-full bg-error shrink-0" />
                  <span className="truncate flex-1" title={entry.url}>
                    Closed duplicate on <span className="font-medium">{entry.domain}</span>
                  </span>
                  <span className="text-base-content/40 shrink-0">
                    {timeAgo(new Date(entry.timestamp))}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
