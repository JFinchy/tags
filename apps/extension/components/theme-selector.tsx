import React, { useEffect, useState } from 'react';
import { SwatchIcon } from '@heroicons/react/24/outline';
import browser from 'webextension-polyfill';

const THEMES = [
  "forest",
  "light",
  "dark",
  "cupcake",
  "corporate",
  "synthwave",
  "retro",
  "cyberpunk",
  "garden",
  "lofi",
  "pastel",
  "fantasy",
  "wireframe",
  "cmyk",
  "autumn",
  "business",
  "acid",
  "night",
  "coffee",
  "winter"
];

export function ThemeSelector() {
  const [theme, setTheme] = useState<string>('forest');

  useEffect(() => {
    // Load saved theme from extension storage
    const loadTheme = async () => {
      try {
        const result = await browser.storage.local.get('theme');
        const savedTheme = result.theme;
        if (savedTheme && THEMES.includes(savedTheme)) {
          applyTheme(savedTheme);
        } else {
          // Default
          applyTheme('forest'); 
        }
      } catch (error) {
        console.error('Failed to load theme:', error);
      }
    };

    loadTheme();

    // Listen for storage changes to sync across popup and content script
    const handleStorageChange = (changes: any, area: string) => {
      if (area === 'local' && changes.theme) {
        applyTheme(changes.theme.newValue);
      }
    };

    browser.storage.onChanged.addListener(handleStorageChange);
    return () => browser.storage.onChanged.removeListener(handleStorageChange);
  }, []);

  const applyTheme = (newTheme: string) => {
    setTheme(newTheme);
    
    // 1. Apply to documentElement (for Popup)
    document.documentElement.setAttribute('data-theme', newTheme);

    // 2. Apply to Shadow DOM root if we are in a content script
    // We can try to find the shadow host or a specific container.
    // Since this component is rendered inside the shadow root, we can look up.
    // However, traversing up out of shadow root is tricky if we want to style the HOST.
    // A better way is to have a Context or Prop pass the theme to the top-level container.
    // BUT, for a quick fix that often works in WXT content scripts:
    
    // Dispatch a custom event that the Overlay can listen to?
    // Or simply rely on the storage listener in the Overlay (which we will add).
  };

  const handleThemeChange = async (newTheme: string) => {
    applyTheme(newTheme);
    await browser.storage.local.set({ theme: newTheme });
  };

  return (
    <div className="dropdown dropdown-end">
      <div tabIndex={0} role="button" className="btn btn-ghost btn-circle btn-sm" title="Change Theme">
        <SwatchIcon className="w-5 h-5" />
      </div>
      <ul tabIndex={0} className="dropdown-content z-[50] menu p-2 shadow bg-base-100 rounded-box w-52 max-h-96 overflow-y-auto flex-nowrap block">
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
  );
}