"use client";

import * as React from "react";
import { cn } from "../../lib/utils";

export interface BadgeProps extends React.HTMLAttributes<HTMLDivElement> {
	variant?: "default" | "outline" | "ghost";
	color?: "primary" | "secondary" | "accent" | "neutral" | "info" | "success" | "warning" | "error";
	size?: "xs" | "sm" | "md" | "lg" | "xl";
}

/**
 * Badge component using DaisyUI styling with multiple variants and colors
 * 
 * @example
 * <Badge color="primary">Primary Badge</Badge>
 * <Badge variant="outline" color="success">Success</Badge>
 * <Badge size="lg" color="warning">Large Warning</Badge>
 */
const Badge = React.forwardRef<HTMLDivElement, BadgeProps>(
	({ 
		className,
		variant = "default",
		color = "neutral",
		size = "md",
		children,
		...props 
	}, ref) => {
		const badgeClasses = cn(
			// Base DaisyUI badge class
			"badge",
			
			// Variant styles
			{
				"badge-outline": variant === "outline",
				"badge-ghost": variant === "ghost",
			},
			
			// Color variants
			{
				"badge-primary": color === "primary",
				"badge-secondary": color === "secondary",
				"badge-accent": color === "accent",
				"badge-neutral": color === "neutral",
				"badge-info": color === "info",
				"badge-success": color === "success",
				"badge-warning": color === "warning",
				"badge-error": color === "error",
			},
			
			// Size variants
			{
				"badge-xs": size === "xs",
				"badge-sm": size === "sm",
				"badge-md": size === "md",
				"badge-lg": size === "lg",
				"badge-xl": size === "xl",
			},
			
			className
		);

		return (
			<div ref={ref} className={badgeClasses} {...props}>
				{children}
			</div>
		);
	}
);

Badge.displayName = "Badge";

export { Badge }; 