// Settings/rules/stats persistence for duplicate-tab prevention (No Twins).

import type {
  DedupeAction,
  DedupeActivityEntry,
  DedupeRule,
  DedupeSettings,
  DedupeStats,
  StorageProvider,
  UrlMatchStrategy,
} from '../types/index.js';
import { matchesRulePattern } from '../utils/url-matching.js';
import { EventEmitter } from './event-emitter.js';

const SETTINGS_KEY = 'dedupeSettings';
const STATS_KEY = 'dedupeStats';
const ACTIVITY_KEY = 'dedupeActivity';
const MAX_ACTIVITY_ENTRIES = 20;

export function defaultMatchStrategy(): UrlMatchStrategy {
  return {
    ignorePath: false,
    ignoreQueryString: false,
    ignoreHash: true,
  };
}

export function defaultDedupeSettings(): DedupeSettings {
  return {
    enabled: true,
    scope: 'all-windows',
    scopeMode: 'all-sites',
    defaultAction: 'close-new-switch',
    defaultMatchStrategy: defaultMatchStrategy(),
    respectNativeDuplicate: true,
    rules: [],
  };
}

function defaultDedupeStats(): DedupeStats {
  return {
    duplicatesPrevented: 0,
    domainCounts: {},
    lastResetAt: new Date(),
  };
}

export class DedupeService extends EventEmitter {
  private provider: StorageProvider;
  private settings: DedupeSettings = defaultDedupeSettings();
  private stats: DedupeStats = defaultDedupeStats();
  private activity: DedupeActivityEntry[] = [];

  constructor(provider: StorageProvider) {
    super();
    this.provider = provider;
  }

  async initialize(): Promise<void> {
    try {
      const storedSettings = await this.provider.get<DedupeSettings>(SETTINGS_KEY);
      if (storedSettings) {
        this.settings = {
          ...defaultDedupeSettings(),
          ...storedSettings,
          defaultMatchStrategy: {
            ...defaultMatchStrategy(),
            ...storedSettings.defaultMatchStrategy,
          },
          rules: (storedSettings.rules ?? []).map((r) => ({
            ...r,
            createdAt: new Date(r.createdAt),
          })),
        };
      } else {
        await this.saveSettings();
      }

      const storedStats = await this.provider.get<DedupeStats>(STATS_KEY);
      if (storedStats) {
        this.stats = {
          ...defaultDedupeStats(),
          ...storedStats,
          lastResetAt: new Date(storedStats.lastResetAt),
        };
      }

      const storedActivity = await this.provider.get<DedupeActivityEntry[]>(ACTIVITY_KEY);
      if (storedActivity) {
        this.activity = storedActivity.map((a) => ({ ...a, timestamp: new Date(a.timestamp) }));
      }
    } catch (error) {
      console.error('Failed to initialize DedupeService:', error);
    }
  }

  // --------------------------------------------------------------------
  // Settings
  // --------------------------------------------------------------------

  getSettings(): DedupeSettings {
    return this.settings;
  }

  async updateSettings(partial: Partial<Omit<DedupeSettings, 'rules'>>): Promise<DedupeSettings> {
    this.settings = {
      ...this.settings,
      ...partial,
      defaultMatchStrategy: partial.defaultMatchStrategy
        ? { ...this.settings.defaultMatchStrategy, ...partial.defaultMatchStrategy }
        : this.settings.defaultMatchStrategy,
    };
    await this.saveSettings();
    this.emit('settings:updated', this.settings);
    return this.settings;
  }

  // --------------------------------------------------------------------
  // Rules
  // --------------------------------------------------------------------

  async addRule(data: {
    pattern: string;
    preventDuplicates: boolean;
    action?: DedupeAction;
    matchStrategy?: UrlMatchStrategy;
  }): Promise<DedupeRule> {
    const rule: DedupeRule = {
      id: generateRuleId(),
      pattern: data.pattern.trim(),
      preventDuplicates: data.preventDuplicates,
      action: data.action,
      matchStrategy: data.matchStrategy,
      createdAt: new Date(),
    };
    this.settings = { ...this.settings, rules: [...this.settings.rules, rule] };
    await this.saveSettings();
    this.emit('rule:added', rule);
    return rule;
  }

  async updateRule(
    id: string,
    data: Partial<Pick<DedupeRule, 'pattern' | 'preventDuplicates' | 'action' | 'matchStrategy'>>
  ): Promise<DedupeRule | null> {
    const existing = this.settings.rules.find((r) => r.id === id);
    if (!existing) return null;

    const updated: DedupeRule = { ...existing, ...data };
    this.settings = {
      ...this.settings,
      rules: this.settings.rules.map((r) => (r.id === id ? updated : r)),
    };
    await this.saveSettings();
    this.emit('rule:updated', updated);
    return updated;
  }

  async removeRule(id: string): Promise<void> {
    this.settings = { ...this.settings, rules: this.settings.rules.filter((r) => r.id !== id) };
    await this.saveSettings();
    this.emit('rule:removed', { id });
  }

  /** Finds the most specific rule (longest pattern) matching a URL, if any. */
  findRuleForUrl(url: string): DedupeRule | undefined {
    return this.settings.rules
      .filter((rule) => matchesRulePattern(url, rule.pattern))
      .sort((a, b) => b.pattern.length - a.pattern.length)[0];
  }

  resolveMatchStrategyFor(url: string): UrlMatchStrategy {
    return this.findRuleForUrl(url)?.matchStrategy ?? this.settings.defaultMatchStrategy;
  }

  resolveActionFor(url: string): DedupeAction {
    return this.findRuleForUrl(url)?.action ?? this.settings.defaultAction;
  }

  /**
   * True when a matching rule explicitly says so, or — for URLs with no
   * rule — when scopeMode's default for unlisted sites says so
   * ('all-sites' prevents by default; 'listed-sites-only' doesn't).
   */
  isUrlPrevented(url: string): boolean {
    const rule = this.findRuleForUrl(url);
    if (rule) return rule.preventDuplicates;
    return this.settings.scopeMode === 'all-sites';
  }

  /** True when prevention should be skipped for this URL. */
  isSkippedByScope(url: string): boolean {
    return !this.isUrlPrevented(url);
  }

  // --------------------------------------------------------------------
  // Stats
  // --------------------------------------------------------------------

  getStats(): DedupeStats {
    return this.stats;
  }

  async recordPrevented(entry: {
    domain: string;
    url: string;
    action: DedupeAction;
  }): Promise<void> {
    this.stats = {
      ...this.stats,
      duplicatesPrevented: this.stats.duplicatesPrevented + 1,
      domainCounts: {
        ...this.stats.domainCounts,
        [entry.domain]: (this.stats.domainCounts[entry.domain] || 0) + 1,
      },
    };

    const activityEntry: DedupeActivityEntry = {
      id: generateActivityId(),
      domain: entry.domain,
      url: entry.url,
      action: entry.action,
      timestamp: new Date(),
    };
    this.activity = [activityEntry, ...this.activity].slice(0, MAX_ACTIVITY_ENTRIES);

    await Promise.all([this.saveStats(), this.saveActivity()]);
    this.emit('stats:updated', this.stats);
    this.emit('activity:updated', this.activity);
  }

  async resetStats(): Promise<void> {
    this.stats = defaultDedupeStats();
    await this.saveStats();
    this.emit('stats:updated', this.stats);
  }

  getActivity(): DedupeActivityEntry[] {
    return this.activity;
  }

  async clearActivity(): Promise<void> {
    this.activity = [];
    await this.saveActivity();
    this.emit('activity:updated', this.activity);
  }

  // --------------------------------------------------------------------
  // Export / import
  // --------------------------------------------------------------------

  exportSettings(): string {
    return JSON.stringify(this.settings, null, 2);
  }

  async importSettings(json: string): Promise<DedupeSettings> {
    const parsed = JSON.parse(json) as DedupeSettings;
    this.settings = {
      ...defaultDedupeSettings(),
      ...parsed,
      defaultMatchStrategy: { ...defaultMatchStrategy(), ...parsed.defaultMatchStrategy },
      rules: (parsed.rules ?? []).map((r) => ({ ...r, createdAt: new Date(r.createdAt) })),
    };
    await this.saveSettings();
    this.emit('settings:updated', this.settings);
    return this.settings;
  }

  private async saveSettings(): Promise<void> {
    await this.provider.set(SETTINGS_KEY, this.settings);
  }

  private async saveStats(): Promise<void> {
    await this.provider.set(STATS_KEY, this.stats);
  }

  private async saveActivity(): Promise<void> {
    await this.provider.set(ACTIVITY_KEY, this.activity);
  }
}

function generateRuleId(): string {
  return `rule_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

function generateActivityId(): string {
  return `activity_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}
