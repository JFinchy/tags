import type {
  DedupeAction,
  DedupeActivityEntry,
  DedupeRule,
  DedupeSettings,
  DedupeStats,
} from '@tag-manager/core';
import type { UrlMatchStrategy } from '@tag-manager/url';
import browser from 'webextension-polyfill';

export interface DuplicateTabInfo {
  id: number;
  title: string;
  url: string;
  favIconUrl?: string;
  active: boolean;
  windowId: number;
}

export interface DuplicateGroup {
  key: string;
  tabs: DuplicateTabInfo[];
}

export interface NoTwinsState {
  settings: DedupeSettings;
  stats: DedupeStats;
  activity: DedupeActivityEntry[];
  openTabCount: number;
}

type OutgoingMessage =
  | { type: 'GET_STATE' }
  | { type: 'UPDATE_SETTINGS'; payload: Partial<Omit<DedupeSettings, 'rules'>> }
  | {
      type: 'ADD_RULE';
      payload: {
        pattern: string;
        preventDuplicates: boolean;
        action?: DedupeAction;
        matchStrategy?: UrlMatchStrategy;
      };
    }
  | {
      type: 'UPDATE_RULE';
      payload: {
        id: string;
        data: Partial<
          Pick<DedupeRule, 'pattern' | 'preventDuplicates' | 'action' | 'matchStrategy'>
        >;
      };
    }
  | { type: 'REMOVE_RULE'; payload: { id: string } }
  | { type: 'GET_DUPLICATES' }
  | { type: 'CLOSE_TAB'; payload: { tabId: number } }
  | { type: 'RESCAN' }
  | { type: 'EXPORT_SETTINGS' }
  | { type: 'IMPORT_SETTINGS'; payload: { json: string } }
  | { type: 'RESET_STATS' }
  | { type: 'CLEAR_ACTIVITY' };

interface ApiResult<T> {
  success: boolean;
  data?: T;
  message?: string;
}

async function send<T>(message: OutgoingMessage): Promise<ApiResult<T>> {
  try {
    return (await browser.runtime.sendMessage(message)) as ApiResult<T>;
  } catch (error) {
    console.error('No Twins messaging error:', error);
    return { success: false, message: (error as Error).message };
  }
}

export const NoTwinsService = {
  getState: () => send<NoTwinsState>({ type: 'GET_STATE' }),
  updateSettings: (payload: Partial<Omit<DedupeSettings, 'rules'>>) =>
    send<DedupeSettings>({ type: 'UPDATE_SETTINGS', payload }),
  addRule: (payload: {
    pattern: string;
    preventDuplicates: boolean;
    action?: DedupeAction;
    matchStrategy?: UrlMatchStrategy;
  }) => send<DedupeRule>({ type: 'ADD_RULE', payload }),
  updateRule: (
    id: string,
    data: Partial<Pick<DedupeRule, 'pattern' | 'preventDuplicates' | 'action' | 'matchStrategy'>>
  ) => send<DedupeRule>({ type: 'UPDATE_RULE', payload: { id, data } }),
  removeRule: (id: string) => send<void>({ type: 'REMOVE_RULE', payload: { id } }),
  getDuplicates: () => send<DuplicateGroup[]>({ type: 'GET_DUPLICATES' }),
  closeTab: (tabId: number) => send<void>({ type: 'CLOSE_TAB', payload: { tabId } }),
  rescan: () => send<void>({ type: 'RESCAN' }),
  exportSettings: () => send<string>({ type: 'EXPORT_SETTINGS' }),
  importSettings: (json: string) =>
    send<DedupeSettings>({ type: 'IMPORT_SETTINGS', payload: { json } }),
  resetStats: () => send<void>({ type: 'RESET_STATS' }),
  clearActivity: () => send<void>({ type: 'CLEAR_ACTIVITY' }),
};
