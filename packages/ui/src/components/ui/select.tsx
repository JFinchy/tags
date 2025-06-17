"use client";

import * as React from "react";
import * as RadixSelect from "@radix-ui/react-select";
import { CheckIcon, ChevronDownIcon } from "@radix-ui/react-icons";
import { cn } from "../../lib/utils";

export interface SelectItem {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps {
  items: SelectItem[];
  placeholder?: string;
  /** controlled value */
  value?: string;
  /** uncontrolled default value */
  defaultValue?: string;
  onValueChange?: (val: string) => void;
  size?: "xs" | "sm" | "md" | "lg";
  color?: "primary" | "secondary" | "accent" | "neutral";
  className?: string;
}

/**
 * Select component using Radix Select and DaisyUI styling.
 * Supports sizing and color via DaisyUI `select` classes.
 */
export const Select = React.forwardRef<HTMLButtonElement, SelectProps>(
  (
    {
      items,
      placeholder = "Select…",
      value,
      defaultValue,
      onValueChange,
      size = "md",
      color = "primary",
      className,
    },
    ref
  ) => {
    const triggerClasses = cn(
      "select w-full flex items-center justify-between",
      `select-${size}`,
      color && `select-${color}`,
      className
    );

    return (
      <RadixSelect.Root
        value={value}
        defaultValue={defaultValue}
        onValueChange={onValueChange}
      >
        <RadixSelect.Trigger
          ref={ref}
          className={triggerClasses}
        >
          <RadixSelect.Value placeholder={placeholder} />
          <RadixSelect.Icon>
            <ChevronDownIcon />
          </RadixSelect.Icon>
        </RadixSelect.Trigger>

        <RadixSelect.Portal>
          <RadixSelect.Content className="dropdown-content bg-base-100 rounded-box shadow p-2 w-52 max-h-60 overflow-auto border">
            <RadixSelect.Viewport>
              {items.map((item) => (
                <RadixSelect.Item
                  key={item.value}
                  value={item.value}
                  disabled={item.disabled}
                  className={cn(
                    "select-item px-2 py-1 flex items-center gap-2 rounded-md cursor-pointer",
                    "data-[disabled]:opacity-50 data-[disabled]:pointer-events-none",
                    "data-[state=checked]:bg-primary text-primary-content"
                  )}
                >
                  <RadixSelect.ItemIndicator>
                    <CheckIcon />
                  </RadixSelect.ItemIndicator>
                  <RadixSelect.ItemText>{item.label}</RadixSelect.ItemText>
                </RadixSelect.Item>
              ))}
            </RadixSelect.Viewport>
          </RadixSelect.Content>
        </RadixSelect.Portal>
      </RadixSelect.Root>
    );
  }
);
Select.displayName = "Select";
