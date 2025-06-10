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
	value?: string;
	onChange?: (theme: DaisyUITheme) => void;
	className?: string;
}

/**
 * Theme selector component for switching between DaisyUI themes
 * 
 * @example
 * <ThemeSelector 
 *   value={currentTheme}
 *   onChange={(theme) => setTheme(theme)}
 * />
 */
export function ThemeSelector({ 
	value = "light", 
	onChange,
	className 
}: ThemeSelectorProps) {
	const handleThemeChange = (theme: DaisyUITheme) => {
		// Apply theme to document
		document.documentElement.setAttribute('data-theme', theme);
		
		// Store theme preference
		localStorage.setItem('theme', theme);
		
		// Call onChange callback
		onChange?.(theme);
	};

	// Initialize theme on mount
	React.useEffect(() => {
		const savedTheme = localStorage.getItem('theme') as DaisyUITheme;
		if (savedTheme && DAISYUI_THEMES.includes(savedTheme)) {
			document.documentElement.setAttribute('data-theme', savedTheme);
			onChange?.(savedTheme);
		} else {
			document.documentElement.setAttribute('data-theme', value);
		}
	}, [value, onChange]);

	return (
		<div className={cn("dropdown dropdown-end", className)}>
			<div tabIndex={0} role="button" className="btn btn-outline btn-sm m-1">
				🎨 {value}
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
								value === theme && "active"
							)}
							data-theme={theme}
							onClick={() => handleThemeChange(theme)}
						>
							<span className="flex w-full items-center gap-2">
								<span className="flex shrink-0 items-center gap-1">
									<span className="block h-2 w-2 rounded-full bg-primary"></span>
									<span className="block h-2 w-2 rounded-full bg-secondary"></span>
									<span className="block h-2 w-2 rounded-full bg-accent"></span>
								</span>
								<span className="flex-1 text-left capitalize">{theme}</span>
								{value === theme && (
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