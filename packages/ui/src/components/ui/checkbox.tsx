'use client';

import * as CheckboxPrimitive from '@radix-ui/react-checkbox';
import { CheckIcon } from '@radix-ui/react-icons';
import * as React from 'react';
import { cn } from '../../lib/utils';

export interface CheckboxProps
  extends Omit<React.ComponentPropsWithoutRef<typeof CheckboxPrimitive.Root>, 'color'> {
  color?: 'primary' | 'secondary' | 'accent';
  size?: 'xs' | 'sm' | 'md' | 'lg';
  label?: string;
}

const Checkbox = React.forwardRef<React.ElementRef<typeof CheckboxPrimitive.Root>, CheckboxProps>(
  ({ className, color, size, label, ...props }, ref) => {
    const checkboxClasses = cn(
      'checkbox',
      {
        'checkbox-primary': color === 'primary',
        'checkbox-secondary': color === 'secondary',
        'checkbox-accent': color === 'accent',
      },
      {
        'checkbox-xs': size === 'xs',
        'checkbox-sm': size === 'sm',
        'checkbox-md': size === 'md',
        'checkbox-lg': size === 'lg',
      },
      className
    );

    const id = React.useId();

    const content = (
      <CheckboxPrimitive.Root ref={ref} className={checkboxClasses} {...props}>
        <CheckboxPrimitive.Indicator
          className={cn('flex items-center justify-center text-current')}
        >
          <CheckIcon className="h-4 w-4" />
        </CheckboxPrimitive.Indicator>
      </CheckboxPrimitive.Root>
    );

    if (label) {
      return (
        <div className="form-control">
          {/* biome-ignore lint/a11y/noLabelWithoutControl: the control is rendered inside the label via `content` */}
          <label className="label cursor-pointer justify-start gap-2">
            {content}
            <span className="label-text">{label}</span>
          </label>
        </div>
      );
    }

    return content;
  }
);

Checkbox.displayName = CheckboxPrimitive.Root.displayName;

export { Checkbox };
