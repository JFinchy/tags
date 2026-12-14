'use client';

import * as React from 'react';
import { cn } from '../../lib/utils';

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  variant?: 'default' | 'ghost';
  inputSize?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  color?: 'primary' | 'secondary' | 'accent' | 'neutral' | 'info' | 'success' | 'warning' | 'error';
  label?: string;
  helper?: string;
  error?: string;
  startIcon?: React.ReactNode;
  endIcon?: React.ReactNode;
  floating?: boolean;
}

/**
 * Input component using DaisyUI styling with multiple variants and states
 *
 * @example
 * <Input label="Email" placeholder="Enter your email" />
 * <Input color="error" error="This field is required" />
 * <Input variant="ghost" startIcon={<SearchIcon />} />
 */
const Input = React.forwardRef<HTMLInputElement, InputProps>(
  (
    {
      className,
      variant = 'default',
      inputSize = 'md',
      color,
      label,
      helper,
      error,
      startIcon,
      endIcon,
      floating = false,
      id,
      ...props
    },
    ref
  ) => {
    const generatedId = React.useId();
    const inputId = id || generatedId;
    const hasError = Boolean(error);
    const actualColor = hasError ? 'error' : color;

    const inputClasses = cn(
      // Base DaisyUI input class
      'input',

      // Variant styles
      {
        'input-ghost': variant === 'ghost',
      },

      // Color variants
      {
        'input-primary': actualColor === 'primary',
        'input-secondary': actualColor === 'secondary',
        'input-accent': actualColor === 'accent',
        'input-neutral': actualColor === 'neutral',
        'input-info': actualColor === 'info',
        'input-success': actualColor === 'success',
        'input-warning': actualColor === 'warning',
        'input-error': actualColor === 'error',
      },

      // Size variants
      {
        'input-xs': inputSize === 'xs',
        'input-sm': inputSize === 'sm',
        'input-md': inputSize === 'md',
        'input-lg': inputSize === 'lg',
        'input-xl': inputSize === 'xl',
      },

      className
    );

    const inputElement = <input ref={ref} id={inputId} className={inputClasses} {...props} />;

    // Floating label variant
    if (floating && label) {
      return (
        <div className="form-control">
          {/* biome-ignore lint/a11y/noLabelWithoutControl: the input is rendered inside the label via `inputElement` */}
          <label className="floating-label">
            {inputElement}
            <span>{label}</span>
          </label>
          {(helper || error) && (
            <div className="label">
              <span className={cn('label-text-alt', hasError && 'text-error')}>
                {error || helper}
              </span>
            </div>
          )}
        </div>
      );
    }

    // Regular input with icons
    if (startIcon || endIcon) {
      return (
        <div className="form-control">
          {label && (
            <div className="label">
              <span className="label-text">{label}</span>
            </div>
          )}
          <label className="input input-bordered flex items-center gap-2">
            {startIcon}
            <input ref={ref} id={inputId} className="grow" {...props} />
            {endIcon}
          </label>
          {(helper || error) && (
            <div className="label">
              <span className={cn('label-text-alt', hasError && 'text-error')}>
                {error || helper}
              </span>
            </div>
          )}
        </div>
      );
    }

    // Standard input
    return (
      <div className="form-control">
        {label && (
          <div className="label">
            <span className="label-text">{label}</span>
          </div>
        )}
        {inputElement}
        {(helper || error) && (
          <div className="label">
            <span className={cn('label-text-alt', hasError && 'text-error')}>
              {error || helper}
            </span>
          </div>
        )}
      </div>
    );
  }
);

Input.displayName = 'Input';

export { Input };
