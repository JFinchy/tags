import React, { useEffect, useState, useRef } from 'react';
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
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Load saved theme from extension storage
    const loadTheme = async () => {
      try {
        const result = await browser.storage.local.get('theme');
        const savedTheme = result.theme;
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

    // Listen for storage changes to sync across popup and content script
    const handleStorageChange = (changes: any, area: string) => {
      if (area === 'local' && changes.theme) {
        applyTheme(changes.theme.newValue);
      }
    };

    const handleClickOutside = (event: MouseEvent) => {
      if (!isOpen) return;
      // Use composedPath to handle Shadow DOM events correctly
      const path = event.composedPath();
      const isInside = path.some(node => node === dropdownRef.current);
      if (!isInside) {
        setIsOpen(false);
      }
    };

    browser.storage.onChanged.addListener(handleStorageChange);
    document.addEventListener('mousedown', handleClickOutside);

    return () => {
      browser.storage.onChanged.removeListener(handleStorageChange);
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, []);

  const applyTheme = (newTheme: string) => {
    setTheme(newTheme);
    document.documentElement.setAttribute('data-theme', newTheme);
  };

  const handleThemeChange = async (newTheme: string) => {
    applyTheme(newTheme);
    await browser.storage.local.set({ theme: newTheme });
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
