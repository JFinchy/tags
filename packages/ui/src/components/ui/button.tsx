'use client';

import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import * as React from 'react';
import { cn } from '../../lib/utils';

const buttonVariants = cva('btn', {
  defaultVariants: {
    variant: 'primary',
    size: 'md',
    buttonStyle: 'solid',
    shape: undefined,
    loading: false,
  },
  variants: {
    variant: {
      primary: 'btn-primary',
      secondary: 'btn-secondary',
      accent: 'btn-accent',
      neutral: 'btn-neutral',
      info: 'btn-info',
      success: 'btn-success',
      warning: 'btn-warning',
      error: 'btn-error',
      ghost: 'btn-ghost',
      link: 'btn-link',
    },
    size: {
      xs: 'btn-xs',
      sm: 'btn-sm',
      md: 'btn-md',
      lg: 'btn-lg',
      xl: 'btn-xl',
    },
    buttonStyle: {
      solid: '',
      outline: 'btn-outline',
      ghost: 'btn-ghost',
      link: 'btn-link',
    },
    shape: {
      wide: 'btn-wide',
      block: 'btn-block',
      square: 'btn-square',
      circle: 'btn-circle',
    },
    loading: {
      true: 'loading',
      false: '',
    },
  },
});

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  /**
   * Legacy color prop - use variant instead
   * @deprecated Use variant instead
   */
  color?: 'primary' | 'secondary' | 'accent' | 'neutral' | 'info' | 'success' | 'warning' | 'error';
  /**
   * For backward compatibility with old API
   */
  wide?: boolean;
  block?: boolean;
  square?: boolean;
  circle?: boolean;
  asChild?: boolean;
  children: React.ReactNode;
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
  (
    {
      variant,
      size,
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
    },
    ref
  ) => {
    // Handle legacy props for backward compatibility
    const effectiveVariant = color || variant;

    // Determine shape based on props
    let shape: 'wide' | 'block' | 'square' | 'circle' | undefined;
    if (wide) shape = 'wide';
    if (block) shape = 'block';
    if (square) shape = 'square';
    if (circle) shape = 'circle';

    const buttonClasses = cn(
      buttonVariants({
        variant: effectiveVariant,
        size,
        buttonStyle,
        shape,
        loading,
      }),
      className
    );

    const Comp = asChild ? Slot : 'button';

    // When using asChild, we need to ensure only a single child is passed to Slot
    if (asChild) {
      if (loading) {
        // Show only loading spinner when loading
        return (
          <Comp
            ref={ref}
            className={buttonClasses}
            disabled={disabled || Boolean(loading)}
            {...props}
          >
            <span className="loading loading-spinner loading-xs"></span>
          </Comp>
        );
      }
      // Show only children when not loading
      return (
        <Comp ref={ref} className={buttonClasses} disabled={disabled} {...props}>
          {children}
        </Comp>
      );
    }

    // Regular button can have multiple children
    return (
      <Comp ref={ref} className={buttonClasses} disabled={disabled || Boolean(loading)} {...props}>
        {loading && <span className="loading loading-spinner loading-xs"></span>}
        {children}
      </Comp>
    );
  }
);

Button.displayName = 'Button';

export { Button };
