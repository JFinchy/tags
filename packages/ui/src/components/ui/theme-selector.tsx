import React, { useEffect, useState, useRef } from 'react';
import { SwatchIcon } from '@heroicons/react/24/outline';
import { useTagManager } from '../../contexts/TagManagerContext';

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
  const { isMock } = useTagManager();
  const [theme, setTheme] = useState<string>('forest');
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  // Helper to get browser API safely without top-level import
  const getBrowser = () => {
    // @ts-ignore
    if (typeof browser !== 'undefined') return browser;
    // @ts-ignore
    if (typeof chrome !== 'undefined') return chrome;
    return undefined;
  };

  useEffect(() => {
    // Load saved theme
    const loadTheme = async () => {
      try {
        let savedTheme: string | null = null;
        
        if (isMock) {
          savedTheme = localStorage.getItem('theme');
        } else {
          const b = getBrowser();
          if (b?.storage?.local) {
            const result = await b.storage.local.get('theme');
            savedTheme = result.theme as string;
          }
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
    if (!isMock) {
      const b = getBrowser();
      const handleStorageChange = (changes: any, area: string) => {
        if (area === 'local' && changes.theme) {
          applyTheme(changes.theme.newValue);
        }
      };

      if (b?.storage?.onChanged) {
        b.storage.onChanged.addListener(handleStorageChange);
        return () => b.storage.onChanged.removeListener(handleStorageChange);
      }
    }
  }, [isMock]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (!isOpen) return;
      // Use composedPath to handle Shadow DOM events correctly
      const path = event.composedPath();
      const isInside = path.some(node => node === dropdownRef.current);
      if (!isInside) {
        setIsOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen]);

  const applyTheme = (newTheme: string) => {
    setTheme(newTheme);
    document.documentElement.setAttribute('data-theme', newTheme);
  };

  const handleThemeChange = async (newTheme: string) => {
    applyTheme(newTheme);
    
    if (isMock) {
      localStorage.setItem('theme', newTheme);
    } else {
      const b = getBrowser();
      if (b?.storage?.local) {
        await b.storage.local.set({ theme: newTheme });
      }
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
