import { ArrowDownTrayIcon, ArrowUpTrayIcon, TrashIcon } from '@heroicons/react/24/outline';
import type { DedupeAction, DedupeRule, DedupeScope, DedupeScopeMode } from '@tag-manager/core';
import { Button, Card, Input, Switch } from '@tag-manager/ui';
import type { UrlMatchStrategy } from '@tag-manager/url';
import type React from 'react';
import { useCallback, useEffect, useState } from 'react';
import browser from 'webextension-polyfill';
import { NoTwinsService, type NoTwinsState } from '@/services/no-twins-messaging';
import { cleanRulePattern } from '@/services/popup-rule';
import { ThemeToggle } from './theme-toggle';

const ACTION_LABELS: Record<DedupeAction, string> = {
  'close-new-stay': 'Close the new tab, stay put',
  'close-old-stay': 'Close the old tab, stay put',
  'close-new-switch': 'Close the new tab, switch to the old one',
  'close-old-switch': 'Close the old tab, switch to the new one',
};

export function OptionsApp() {
  const [state, setState] = useState<NoTwinsState | null>(null);
  const [newPattern, setNewPattern] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');

  const refresh = useCallback(async () => {
    const result = await NoTwinsService.getState();
    if (result.success && result.data) setState(result.data);
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const updateSettings = async (partial: Parameters<typeof NoTwinsService.updateSettings>[0]) => {
    const result = await NoTwinsService.updateSettings(partial);
    if (result.success && result.data) setState((s) => (s ? { ...s, settings: result.data! } : s));
  };

  const addRule = async () => {
    const pattern = cleanRulePattern(newPattern);
    if (!pattern || !state) return;
    // Matches the section title's meaning: in all-sites mode, adding to the
    // list creates an exception (allow); in listed-sites-only mode, it
    // creates a monitored site (prevent).
    await NoTwinsService.addRule({
      pattern,
      preventDuplicates: state.settings.scopeMode === 'listed-sites-only',
    });
    setNewPattern('');
    await refresh();
  };

  const removeRule = async (id: string) => {
    await NoTwinsService.removeRule(id);
    await refresh();
  };

  const updateRulePrevented = async (rule: DedupeRule, preventDuplicates: boolean) => {
    await NoTwinsService.updateRule(rule.id, { preventDuplicates });
    await refresh();
  };

  const updateRuleAction = async (rule: DedupeRule, action: DedupeAction) => {
    await NoTwinsService.updateRule(rule.id, { action });
    await refresh();
  };

  const updateRuleStrategy = async (
    rule: DedupeRule,
    field: keyof UrlMatchStrategy,
    value: boolean,
    fallback: UrlMatchStrategy
  ) => {
    const current = rule.matchStrategy ?? fallback;
    await NoTwinsService.updateRule(rule.id, { matchStrategy: { ...current, [field]: value } });
    await refresh();
  };

  const exportSettings = async () => {
    const result = await NoTwinsService.exportSettings();
    if (!result.success || !result.data) return;
    const blob = new Blob([result.data], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'no-twins-settings.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const importSettings = async () => {
    if (!importText.trim()) return;
    const result = await NoTwinsService.importSettings(importText);
    if (result.success) {
      setImportText('');
      setImportOpen(false);
      await refresh();
    }
  };

  const resetStats = async () => {
    await NoTwinsService.resetStats();
    await refresh();
  };

  if (!state) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-base-100">
        <span className="loading loading-spinner loading-lg" />
      </div>
    );
  }

  const { settings, stats } = state;
  const topDomains = Object.entries(stats.domainCounts)
    .sort(([, a], [, b]) => b - a)
    .slice(0, 5);
  const listHelperText =
    settings.scopeMode === 'all-sites'
      ? 'Prevented everywhere by default. Add a site below to change its behavior.'
      : 'Only prevented on sites you list below. Add a site below to change its behavior.';

  return (
    <div className="min-h-screen bg-base-100 text-base-content">
      <div className="max-w-2xl mx-auto p-6 space-y-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-4">
            <img
              src={browser.runtime.getURL('icon-128.png')}
              alt=""
              className="w-14 h-14 shrink-0"
            />
            <div>
              <h1 className="text-2xl font-bold leading-tight">No Twins</h1>
              <p className="text-sm font-medium text-base-content/80">Prevent duplicate tabs</p>
              <p className="text-xs text-base-content/50 mt-0.5">
                Stop duplicate tabs before they clutter your browser.
              </p>
            </div>
          </div>
          <ThemeToggle />
        </div>

        <Card variant="bordered">
          <Card.Body>
            <Card.Title>General</Card.Title>
            <div className="space-y-3 mt-2">
              <Row label="Prevent duplicate tabs">
                <Switch
                  checked={settings.enabled}
                  onChange={() => updateSettings({ enabled: !settings.enabled })}
                  color="primary"
                />
              </Row>
              <Row label="Scope">
                <select
                  className="select select-sm select-bordered"
                  value={settings.scope}
                  onChange={(e) => updateSettings({ scope: e.target.value as DedupeScope })}
                >
                  <option value="all-windows">All windows</option>
                  <option value="current-window">Current window only</option>
                </select>
              </Row>
              <Row label="Applies to">
                <select
                  className="select select-sm select-bordered"
                  value={settings.scopeMode}
                  onChange={(e) => updateSettings({ scopeMode: e.target.value as DedupeScopeMode })}
                >
                  <option value="all-sites">All sites (with exceptions)</option>
                  <option value="listed-sites-only">Listed sites only</option>
                </select>
              </Row>
              <Row label="Default action">
                <select
                  className="select select-sm select-bordered"
                  value={settings.defaultAction}
                  onChange={(e) =>
                    updateSettings({ defaultAction: e.target.value as DedupeAction })
                  }
                >
                  {Object.entries(ACTION_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </Row>
              <Row label="Respect Chrome's native &quot;Duplicate tab&quot; action">
                <Switch
                  checked={settings.respectNativeDuplicate}
                  onChange={() =>
                    updateSettings({ respectNativeDuplicate: !settings.respectNativeDuplicate })
                  }
                  color="primary"
                />
              </Row>
            </div>
          </Card.Body>
        </Card>

        <Card variant="bordered">
          <Card.Body>
            <Card.Title>Default URL matching</Card.Title>
            <p className="text-xs text-base-content/60 mb-2">
              Applies globally unless a site below overrides it.
            </p>
            <MatchStrategyCheckboxes
              strategy={settings.defaultMatchStrategy}
              onChange={(field, value) =>
                updateSettings({
                  defaultMatchStrategy: { ...settings.defaultMatchStrategy, [field]: value },
                })
              }
            />
          </Card.Body>
        </Card>

        <Card variant="bordered">
          <Card.Body>
            <Card.Title>Site rules</Card.Title>
            <p className="text-xs text-base-content/60 mb-2">{listHelperText}</p>
            <div className="flex gap-2 mt-2 mb-3">
              <Input
                placeholder="example.com or docs.google.com/document"
                value={newPattern}
                onChange={(e) => setNewPattern(e.target.value)}
                inputSize="sm"
                className="flex-1"
              />
              <Button size="sm" onClick={addRule}>
                Add
              </Button>
            </div>

            {settings.rules.length === 0 ? (
              <p className="text-sm text-base-content/50 py-4 text-center">No sites added yet.</p>
            ) : (
              <div className="space-y-3">
                {settings.rules.map((rule) => (
                  <div key={rule.id} className="border border-base-300 rounded-lg p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-sm">{rule.pattern}</span>
                      <button
                        type="button"
                        onClick={() => removeRule(rule.id)}
                        className="btn btn-ghost btn-xs btn-circle"
                        title="Remove"
                      >
                        <TrashIcon className="w-4 h-4" />
                      </button>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-base-content/60">Prevent duplicates here</span>
                      <Switch
                        checked={rule.preventDuplicates}
                        onChange={() => updateRulePrevented(rule, !rule.preventDuplicates)}
                        color="primary"
                        size="sm"
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-base-content/60 w-24 shrink-0">Action</span>
                      <select
                        className="select select-xs select-bordered flex-1"
                        value={rule.action ?? settings.defaultAction}
                        onChange={(e) => updateRuleAction(rule, e.target.value as DedupeAction)}
                      >
                        {Object.entries(ACTION_LABELS).map(([value, label]) => (
                          <option key={value} value={value}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <MatchStrategyCheckboxes
                      strategy={rule.matchStrategy ?? settings.defaultMatchStrategy}
                      onChange={(field, value) =>
                        updateRuleStrategy(rule, field, value, settings.defaultMatchStrategy)
                      }
                      compact
                    />
                  </div>
                ))}
              </div>
            )}
          </Card.Body>
        </Card>

        <Card variant="bordered">
          <Card.Body>
            <Card.Title>Stats</Card.Title>
            <p className="text-sm mt-1">
              {stats.duplicatesPrevented} duplicates prevented since{' '}
              {new Date(stats.lastResetAt).toLocaleDateString()}
            </p>
            {topDomains.length > 0 && (
              <ul className="text-sm text-base-content/70 mt-2 space-y-1">
                {topDomains.map(([domain, count]) => (
                  <li key={domain} className="flex justify-between">
                    <span>{domain}</span>
                    <span>{count}</span>
                  </li>
                ))}
              </ul>
            )}
            <Button size="xs" buttonStyle="outline" className="mt-3" onClick={resetStats}>
              Reset stats
            </Button>
          </Card.Body>
        </Card>

        <Card variant="bordered">
          <Card.Body>
            <Card.Title>Export / import settings</Card.Title>
            <p className="text-xs text-base-content/60 mb-2">
              Carry your rules and defaults to another Chrome profile.
            </p>
            <div className="flex gap-2">
              <Button size="sm" buttonStyle="outline" onClick={exportSettings}>
                <ArrowDownTrayIcon className="w-4 h-4" /> Export
              </Button>
              <Button size="sm" buttonStyle="outline" onClick={() => setImportOpen((v) => !v)}>
                <ArrowUpTrayIcon className="w-4 h-4" /> Import
              </Button>
            </div>
            {importOpen && (
              <div className="mt-3 space-y-2">
                <textarea
                  className="textarea textarea-bordered w-full text-xs font-mono"
                  rows={6}
                  placeholder="Paste exported settings JSON here"
                  value={importText}
                  onChange={(e) => setImportText(e.target.value)}
                />
                <Button size="sm" onClick={importSettings}>
                  Apply
                </Button>
              </div>
            )}
          </Card.Body>
        </Card>
      </div>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="text-sm">{label}</span>
      {children}
    </div>
  );
}

function MatchStrategyCheckboxes({
  strategy,
  onChange,
  compact = false,
}: {
  strategy: UrlMatchStrategy;
  onChange: (field: keyof UrlMatchStrategy, value: boolean) => void;
  compact?: boolean;
}) {
  const textClass = compact ? 'text-xs' : 'text-sm';
  return (
    <div className={`flex flex-wrap gap-x-4 gap-y-1 ${textClass}`}>
      <label className="flex items-center gap-1.5 cursor-pointer">
        <input
          type="checkbox"
          className="checkbox checkbox-xs"
          checked={strategy.ignorePath}
          onChange={(e) => onChange('ignorePath', e.target.checked)}
        />
        Treat different pages (paths) as duplicates
      </label>
      <label className="flex items-center gap-1.5 cursor-pointer">
        <input
          type="checkbox"
          className="checkbox checkbox-xs"
          checked={strategy.ignoreQueryString}
          onChange={(e) => onChange('ignoreQueryString', e.target.checked)}
        />
        Treat different searches (?query) as duplicates
      </label>
      <label className="flex items-center gap-1.5 cursor-pointer">
        <input
          type="checkbox"
          className="checkbox checkbox-xs"
          checked={strategy.ignoreHash}
          onChange={(e) => onChange('ignoreHash', e.target.checked)}
        />
        Treat different #fragments as duplicates
      </label>
    </div>
  );
}
