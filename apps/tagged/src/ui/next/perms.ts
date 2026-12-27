import { browser } from 'wxt/browser';

export interface Asked {
  permissions?: string[];
  origins?: string[];
}

/**
 * Chrome's optional permissions, replaced in tests. `request` only works inside the click itself:
 * call it before awaiting anything.
 */
export interface Perms {
  contains(what: Asked): Promise<boolean>;
  request(what: Asked): Promise<boolean>;
  remove(what: Asked): Promise<boolean>;
  /** Access can also be taken back in Chrome's own settings. */
  onChange(listener: () => void): () => void;
}

export const ALL_SITES: Asked = { origins: ['<all_urls>'] };

export const chromePerms: Perms = {
  contains: async (what) => browser.permissions.contains(what as never),
  request: (what) => browser.permissions.request(what as never),
  remove: async (what) => browser.permissions.remove(what as never),
  onChange(listener) {
    const events = [browser?.permissions?.onAdded, browser?.permissions?.onRemoved];
    for (const event of events) event?.addListener(listener);
    return () => {
      for (const event of events) event?.removeListener(listener);
    };
  },
};
