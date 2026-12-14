import { SwatchIcon } from '@heroicons/react/24/outline';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import browser from 'webextension-polyfill';

// A standalone theme picker (same daisyUI theme set/mechanism as Tag Manager's
// ThemeSelector) that doesn't depend on Tag Manager's TagManagerProvider,
// since No Twins has no relationship to that app's domain state.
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

export function ThemeToggle() {
  const [theme, setTheme] = useState('forest');
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const applyTheme = useCallback((newTheme: string) => {
    setTheme(newTheme);
    document.documentElement.setAttribute('data-theme', newTheme);
  }, []);

  useEffect(() => {
    browser.storage.local.get('theme').then((result) => {
      const saved = result.theme as string | undefined;
      applyTheme(saved && THEMES.includes(saved) ? saved : 'forest');
    });
  }, [applyTheme]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (!isOpen) return;
      const path = event.composedPath();
      if (!path.some((node) => node === dropdownRef.current)) setIsOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen]);

  async function handleThemeChange(newTheme: string) {
    applyTheme(newTheme);
    await browser.storage.local.set({ theme: newTheme });
    setIsOpen(false);
  }

  return (
    <div className="relative" ref={dropdownRef}>
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className="btn btn-ghost btn-circle btn-sm"
        title="Change theme"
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
                  type="button"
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
