"use client";

import * as React from "react";
import * as RadioGroupPrimitive from "@radix-ui/react-radio-group";
import { cn } from "../../lib/utils";

export const RadioGroup = RadioGroupPrimitive.Root;

export interface RadioGroupItemProps extends Omit<React.ComponentPropsWithoutRef<typeof RadioGroupPrimitive.Item>, 'size'> {
  color?: "primary" | "secondary" | "accent" | "success" | "warning" | "info" | "error";
  size?: "xs" | "sm" | "md" | "lg";
  label?: string;
}

const RadioGroupItem = React.forwardRef<React.ElementRef<typeof RadioGroupPrimitive.Item>, RadioGroupItemProps>(
  ({ className, color, size, label, ...props }, ref) => {
    const radioClasses = cn(
      "radio",
      {
        "radio-primary": color === "primary",
        "radio-secondary": color === "secondary",
        "radio-accent": color === "accent",
        "radio-success": color === "success",
        "radio-warning": color === "warning",
        "radio-info": color === "info",
        "radio-error": color === "error",
      },
      {
        "radio-xs": size === "xs",
        "radio-sm": size === "sm",
        "radio-md": size === "md",
        "radio-lg": size === "lg",
      },
      className
    );

    const id = React.useId();

    const radio = (
      <RadioGroupPrimitive.Item ref={ref} id={id} className={radioClasses} {...props}>
        <RadioGroupPrimitive.Indicator className="flex items-center justify-center text-current">
          <div className="h-2 w-2 rounded-full bg-current" />
        </RadioGroupPrimitive.Indicator>
      </RadioGroupPrimitive.Item>
    );

    if (label) {
      return (
        <label htmlFor={id} className="label cursor-pointer gap-2">
          {radio}
          <span className="label-text">{label}</span>
        </label>
      );
    }

    return radio;
  }
);

RadioGroupItem.displayName = RadioGroupPrimitive.Item.displayName;

export { RadioGroupItem };
