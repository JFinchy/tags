"use client";

import * as React from "react";
import { cn } from "../../lib/utils";

const DAISYUI_THEMES = [
	"light",
	"dark", 
	"cupcake",
	"bumblebee",
	"emerald",
	"corporate",
	"synthwave",
	"retro",
	"cyberpunk",
	"valentine",
	"halloween",
	"garden",
	"forest",
	"aqua",
	"lofi",
	"pastel",
	"fantasy",
	"wireframe",
	"black",
	"luxury",
	"dracula",
	"cmyk",
	"autumn",
	"business",
	"acid",
	"lemonade",
	"night",
	"coffee",
	"winter",
	"dim",
	"nord",
	"sunset"
] as const;

export type DaisyUITheme = typeof DAISYUI_THEMES[number];

interface ThemeSelectorProps {
	initialTheme?: DaisyUITheme;
	onThemeChange?: (theme: DaisyUITheme) => void;
	className?: string;
	rootElementRef?: React.RefObject<HTMLElement>;
}

/**
 * Theme selector component for switching between DaisyUI themes.
 * Persists the selected theme to localStorage and syncs across tabs.
 */
export function ThemeSelector({ 
	initialTheme = "light", 
	onThemeChange,
	className,
	rootElementRef
}: ThemeSelectorProps) {
	const [activeTheme, setActiveTheme] = React.useState<DaisyUITheme>(() => {
		if (typeof window !== "undefined") {
			const savedTheme = localStorage.getItem('theme') as DaisyUITheme;
			if (savedTheme && DAISYUI_THEMES.includes(savedTheme)) {
				return savedTheme;
			}
		}
		return initialTheme;
	});

	// Effect to apply the theme to the document, save to localStorage, and notify parent
	React.useEffect(() => {
		if (typeof window !== "undefined") {
			const element = rootElementRef?.current ?? document.documentElement;
			element.setAttribute('data-theme', activeTheme);
			localStorage.setItem('theme', activeTheme);
		}
		onThemeChange?.(activeTheme);
	}, [activeTheme, onThemeChange, rootElementRef]);

	// Effect to listen to storage changes from other tabs/windows
	React.useEffect(() => {
		if (typeof window === "undefined") return;

		const handleStorageChange = (event: StorageEvent) => {
			if (event.key === 'theme' && event.newValue && DAISYUI_THEMES.includes(event.newValue as DaisyUITheme)) {
				const newTheme = event.newValue as DaisyUITheme;
				setActiveTheme(newTheme);
			}
		};

		window.addEventListener('storage', handleStorageChange);
		return () => {
			window.removeEventListener('storage', handleStorageChange);
		};
	}, []); // Empty dependency array ensures this runs once on mount and cleans up on unmount

	const handleThemeButtonClick = (theme: DaisyUITheme) => {
		setActiveTheme(theme);
	};

	return (
		<div className={cn("dropdown dropdown-end", className)}>
			<div tabIndex={0} role="button" className="btn btn-outline btn-sm m-1">
				🎨 {activeTheme} {/* Use internal activeTheme state for display */}
				<svg 
					width="12px" 
					height="12px" 
					className="ml-1 opacity-60 inline-block fill-current" 
					xmlns="http://www.w3.org/2000/svg" 
					viewBox="0 0 2048 2048"
				>
					<path d="m1799 349-1024 1024-1024-1024h2048z"></path>
				</svg>
			</div>
			<ul 
				tabIndex={0} 
				className="dropdown-content menu bg-base-100 rounded-box z-[1] w-52 max-h-96 overflow-y-auto p-2 shadow-2xl border border-base-300"
			>
				{DAISYUI_THEMES.map((theme) => (
					<li key={theme}>
						<button
							className={cn(
								"theme-controller",
								"justify-start",
								activeTheme === theme && "active" // Use internal activeTheme for active state
							)}
							data-theme={theme} // Keep for potential CSS targeting or DaisyUI behavior
							onClick={() => handleThemeButtonClick(theme)}
						>
							<span className="flex w-full items-center gap-2">
								<span className="flex shrink-0 items-center gap-1">
									<span className="block h-2 w-2 rounded-full bg-primary"></span>
									<span className="block h-2 w-2 rounded-full bg-secondary"></span>
									<span className="block h-2 w-2 rounded-full bg-accent"></span>
								</span>
								<span className="flex-1 text-left capitalize">{theme}</span>
								{activeTheme === theme && (
									<svg 
										width="16" 
										height="16" 
										viewBox="0 0 24 24" 
										fill="none" 
										xmlns="http://www.w3.org/2000/svg"
										className="opacity-60"
									>
										<path 
											d="M9 12L11 14L15 10" 
											stroke="currentColor" 
											strokeWidth="2" 
											strokeLinecap="round" 
											strokeLinejoin="round"
										/>
									</svg>
								)}
							</span>
						</button>
					</li>
				))}
			</ul>
		</div>
	);
} 