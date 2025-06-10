"use client";

import * as React from "react";
import { cn } from "../../lib/utils";

export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
	variant?: "default" | "bordered" | "compact" | "side" | "glass";
	size?: "sm" | "md" | "lg";
	imageSrc?: string;
	imageAlt?: string;
	actions?: React.ReactNode;
}

/**
 * Card component using DaisyUI styling with multiple variants
 * 
 * @example
 * <Card variant="bordered">
 *   <CardBody>
 *     <CardTitle>Card Title</CardTitle>
 *     <p>Card content goes here</p>
 *   </CardBody>
 * </Card>
 */
const Card = React.forwardRef<HTMLDivElement, CardProps>(
	({ 
		className,
		variant = "default",
		size = "md",
		imageSrc,
		imageAlt,
		actions,
		children,
		...props 
	}, ref) => {
		const cardClasses = cn(
			// Base DaisyUI card class
			"card",
			
			// Variant styles
			{
				"card-bordered": variant === "bordered",
				"card-compact": variant === "compact",
				"card-side": variant === "side",
				"glass": variant === "glass",
			},
			
			// Size variants
			{
				"w-64": size === "sm",
				"w-96": size === "md",
				"w-[32rem]": size === "lg",
			},
			
			className
		);

		return (
			<div ref={ref} className={cardClasses} {...props}>
				{imageSrc && (
					<figure>
						<img src={imageSrc} alt={imageAlt || ""} />
					</figure>
				)}
				{children}
				{actions && (
					<div className="card-actions justify-end">
						{actions}
					</div>
				)}
			</div>
		);
	}
);

const CardBody = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
	({ className, ...props }, ref) => (
		<div ref={ref} className={cn("card-body", className)} {...props} />
	)
);

const CardTitle = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
	({ className, ...props }, ref) => (
		<div ref={ref} className={cn("card-title", className)} {...props} />
	)
);

const CardActions = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
	({ className, ...props }, ref) => (
		<div ref={ref} className={cn("card-actions", className)} {...props} />
	)
);

Card.displayName = "Card";
CardBody.displayName = "CardBody";
CardTitle.displayName = "CardTitle";
CardActions.displayName = "CardActions";

// Aliases for backward compatibility
const CardContent = CardBody;
const CardHeader = CardTitle;

CardContent.displayName = "CardContent";
CardHeader.displayName = "CardHeader";

export { Card, CardBody, CardTitle, CardActions, CardContent, CardHeader }; 