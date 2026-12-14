'use client';

import { cva, type VariantProps } from 'class-variance-authority';
import * as React from 'react';
import { cn } from '../../lib/utils';

const badgeVariants = cva('badge', {
  defaultVariants: {
    variant: 'default',
    color: 'neutral',
    size: 'md',
  },
  variants: {
    variant: {
      default: '',
      outline: 'badge-outline',
      ghost: 'badge-ghost',
    },
    color: {
      primary: 'badge-primary',
      secondary: 'badge-secondary',
      accent: 'badge-accent',
      neutral: 'badge-neutral',
      info: 'badge-info',
      success: 'badge-success',
      warning: 'badge-warning',
      error: 'badge-error',
    },
    size: {
      xs: 'badge-xs',
      sm: 'badge-sm',
      md: 'badge-md',
      lg: 'badge-lg',
      xl: 'badge-xl',
    },
  },
});

export interface BadgeProps
  extends Omit<React.HTMLAttributes<HTMLDivElement>, 'color'>,
    VariantProps<typeof badgeVariants> {}

/**
 * Badge component using DaisyUI styling with multiple variants and colors
 *
 * @example
 * <Badge color="primary">Primary Badge</Badge>
 * <Badge variant="outline" color="success">Success</Badge>
 * <Badge size="lg" color="warning">Large Warning</Badge>
 */
const Badge = React.forwardRef<HTMLDivElement, BadgeProps>(
  ({ className, variant, color, size, children, ...props }, ref) => {
    const badgeClasses = cn(badgeVariants({ variant, color, size }), className);

    return (
      <div ref={ref} className={badgeClasses} {...props}>
        {children}
      </div>
    );
  }
);

Badge.displayName = 'Badge';

export { Badge };
