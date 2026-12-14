import { SwatchIcon } from '@heroicons/react/24/outline';
import React, { useCallback, useEffect, useRef, useState } from 'react';

const THEMES = [
  'forest',
  'light',
  'dark',
  'cupcake',
  'corporate',
  'synthwave',
  'retro',
  'cyberpunk',
  'garden',
  'lofi',
  'pastel',
  'fantasy',
  'wireframe',
  'cmyk',
  'autumn',
  'business',
  'acid',
  'night',
  'coffee',
  'winter',
];

type ThemeChanges = Record<string, { newValue?: unknown }>;
type ThemeChangeListener = (changes: ThemeChanges, area: string) => void;

interface ExtensionStorageLike {
  local?: {
    get(key: string): Promise<Record<string, unknown>>;
    set(items: Record<string, unknown>): Promise<void>;
  };
  onChanged?: {
    addListener(listener: ThemeChangeListener): void;
    removeListener(listener: ThemeChangeListener): void;
  };
}

// Finds the extension storage API without importing a browser polyfill.
// Ordinary Chrome web pages expose a `chrome` global with no `storage`,
// so check for storage itself rather than for the global.
const getExtensionStorage = (): ExtensionStorageLike | undefined => {
  const g = globalThis as {
    browser?: { storage?: ExtensionStorageLike };
    chrome?: { storage?: ExtensionStorageLike };
  };
  const storage = g.browser?.storage ?? g.chrome?.storage;
  return storage?.local ? storage : undefined;
};

// Decided once: whether the page runs inside an extension does not change.
const IS_MOCK = getExtensionStorage() === undefined;

export function ThemeSelector() {
  const [theme, setTheme] = useState<string>('forest');
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const applyTheme = useCallback((newTheme: string) => {
    setTheme(newTheme);
    document.documentElement.setAttribute('data-theme', newTheme);
  }, []);

  useEffect(() => {
    // Load saved theme
    const loadTheme = async () => {
      try {
        let savedTheme: string | null = null;

        if (IS_MOCK) {
          savedTheme = localStorage.getItem('theme');
        } else {
          const result = await getExtensionStorage()?.local?.get('theme');
          savedTheme = typeof result?.theme === 'string' ? result.theme : null;
        }

        if (savedTheme && THEMES.includes(savedTheme)) {
          applyTheme(savedTheme);
        } else {
          applyTheme('forest');
        }
      } catch (error) {
        console.error('Failed to load theme:', error);
      }
    };

    loadTheme();

    // Listen for storage changes (Extension only)
    if (!IS_MOCK) {
      const onChanged = getExtensionStorage()?.onChanged;
      const handleStorageChange: ThemeChangeListener = (changes, area) => {
        const next = changes.theme?.newValue;
        if (area === 'local' && typeof next === 'string') {
          applyTheme(next);
        }
      };

      if (onChanged) {
        onChanged.addListener(handleStorageChange);
        return () => onChanged.removeListener(handleStorageChange);
      }
    }
  }, [applyTheme]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (!isOpen) return;
      // Use composedPath to handle Shadow DOM events correctly
      const path = event.composedPath();
      const isInside = path.some((node) => node === dropdownRef.current);
      if (!isInside) {
        setIsOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen]);

  const handleThemeChange = async (newTheme: string) => {
    applyTheme(newTheme);

    if (IS_MOCK) {
      localStorage.setItem('theme', newTheme);
    } else {
      await getExtensionStorage()?.local?.set({ theme: newTheme });
    }

    setIsOpen(false); // Close on selection
  };

  return (
    <div className="relative" ref={dropdownRef}>
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="btn btn-ghost btn-circle btn-sm"
        title="Change Theme"
        aria-expanded={isOpen}
      >
        <SwatchIcon className="w-5 h-5" />
      </button>

      {isOpen && (
        <div className="absolute right-0 top-full mt-2 w-52 bg-base-100 rounded-box shadow-xl border border-base-300 z-[1000] max-h-96 overflow-y-auto">
          <ul className="menu p-2">
            {THEMES.map((t) => (
              <li key={t}>
                <button
                  className={`flex justify-between ${theme === t ? 'active' : ''}`}
                  onClick={() => handleThemeChange(t)}
                >
                  <span className="capitalize">{t}</span>
                  {theme === t && <span>✓</span>}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
