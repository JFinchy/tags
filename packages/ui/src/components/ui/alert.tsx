"use client";

import * as React from "react";
import { cn } from "../../lib/utils";

export interface AlertProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?: "info" | "success" | "warning" | "error";
  icon?: React.ReactNode;
}

/** Simple alert wrapper around DaisyUI alert classes */
export const Alert = React.forwardRef<HTMLDivElement, AlertProps>(
  ({ variant = "info", icon, className, children, ...props }, ref) => {
    return (
      <div
        ref={ref}
        role="alert"
        {...props}
        className={cn(
          "alert",
          variant && `alert-${variant}`,
          className
        )}
      >
        {icon && <span>{icon}</span>}
        <span>{children}</span>
      </div>
    );
  }
);
Alert.displayName = "Alert";
