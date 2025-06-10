"use client";

import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cn } from "../../lib/utils";

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
	variant?: "primary" | "secondary" | "accent" | "neutral" | "ghost" | "link" | "outline";
	size?: "xs" | "sm" | "md" | "lg" | "xl";
	color?: "primary" | "secondary" | "accent" | "neutral" | "info" | "success" | "warning" | "error";
	buttonStyle?: "solid" | "outline" | "ghost" | "link";
	loading?: boolean;
	wide?: boolean;
	block?: boolean;
	square?: boolean;
	circle?: boolean;
	asChild?: boolean;
	children: React.ReactNode;
	className?: string;
}

/**
 * Button component using DaisyUI styling with multiple variants and configurations
 * 
 * @example
 * <Button variant="primary" size="md">Click me</Button>
 * <Button color="success" buttonStyle="outline" size="sm" loading>Loading...</Button>
 * <Button buttonStyle="ghost" wide>Wide Button</Button>
 * <Button asChild><Link href="/page">Link Button</Link></Button>
 */
const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
	({ 
		variant = "primary",
		size = "md", 
		color,
		buttonStyle,
		loading = false,
		wide = false,
		block = false,
		square = false,
		circle = false,
		asChild = false,
		className, 
		children, 
		disabled,
		...props 
	}, ref) => {
		const buttonClasses = cn(
			// Base DaisyUI button class
			"btn",
			
			// Color variants (DaisyUI uses btn-{color} pattern)
			{
				"btn-primary": variant === "primary" || color === "primary",
				"btn-secondary": variant === "secondary" || color === "secondary",
				"btn-accent": variant === "accent" || color === "accent",
				"btn-neutral": variant === "neutral" || color === "neutral",
				"btn-info": color === "info",
				"btn-success": color === "success",
				"btn-warning": color === "warning",
				"btn-error": color === "error",
			},
			
			// Style variants
			{
				"btn-outline": variant === "outline" || buttonStyle === "outline",
				"btn-ghost": variant === "ghost" || buttonStyle === "ghost",
				"btn-link": variant === "link" || buttonStyle === "link",
			},
			
			// Size variants
			{
				"btn-xs": size === "xs",
				"btn-sm": size === "sm",
				"btn-md": size === "md",
				"btn-lg": size === "lg",
				"btn-xl": size === "xl",
			},
			
			// Shape and layout modifiers
			{
				"btn-wide": wide,
				"btn-block": block,
				"btn-square": square,
				"btn-circle": circle,
			},
			
			className
		);

		const Comp = asChild ? Slot : "button";

		// When using asChild, we need to ensure only a single child is passed to Slot
		if (asChild) {
			if (loading) {
				// Show only loading spinner when loading
				return (
					<Comp
						ref={ref}
						className={buttonClasses}
						disabled={disabled || loading}
						{...props}
					>
						<span className="loading loading-spinner loading-xs"></span>
					</Comp>
				);
			}
			// Show only children when not loading
			return (
				<Comp
					ref={ref}
					className={buttonClasses}
					disabled={disabled}
					{...props}
				>
					{children}
				</Comp>
			);
		}

		// Regular button can have multiple children
		return (
			<Comp
				ref={ref}
				className={buttonClasses}
				disabled={disabled || loading}
				{...props}
			>
				{loading && (
					<span className="loading loading-spinner loading-xs"></span>
				)}
				{children}
			</Comp>
		);
	}
);

Button.displayName = "Button";

export { Button }; 