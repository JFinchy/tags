"use client";

import * as React from "react";
import { cn } from "../../lib/utils";

export interface SwitchProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'size'> {
  color?: "primary" | "secondary" | "accent" | "success" | "warning" | "info" | "error";
  size?: "xs" | "sm" | "md" | "lg";
}

const Switch = React.forwardRef<HTMLInputElement, SwitchProps>(
  ({ className, color, size, ...props }, ref) => {
    const switchClasses = cn(
      "toggle",
      {
        "toggle-primary": color === "primary",
        "toggle-secondary": color === "secondary",
        "toggle-accent": color === "accent",
        "toggle-success": color === "success",
        "toggle-warning": color === "warning",
        "toggle-info": color === "info",
        "toggle-error": color === "error",
      },
      {
        "toggle-xs": size === "xs",
        "toggle-sm": size === "sm",
        "toggle-md": size === "md",
        "toggle-lg": size === "lg",
      },
      className
    );

    return (
      <input
        type="checkbox"
        className={switchClasses}
        ref={ref}
        {...props}
      />
    );
  }
);

Switch.displayName = "Switch";

export { Switch };
