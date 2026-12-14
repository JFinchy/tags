'use client';

import * as React from 'react';
import { cn } from '../../lib/utils';

export interface ContainerProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl' | '2xl' | 'full';
  padding?: 'none' | 'sm' | 'md' | 'lg';
  className?: string;
}

/**
 * Container component for consistent layout and max-width constraints
 *
 * @example
 * <Container size="lg" padding="lg">
 *   <h1>Page Content</h1>
 * </Container>
 */
const Container = React.forwardRef<HTMLDivElement, ContainerProps>(
  ({ size = 'lg', padding = 'md', className, children, ...props }, ref) => {
    const containerStyles = cn(
      // Base container styles
      'mx-auto w-full',

      // Size variants (max-width)
      {
        'max-w-sm': size === 'sm', // 384px
        'max-w-md': size === 'md', // 448px
        'max-w-lg': size === 'lg', // 512px
        'max-w-xl': size === 'xl', // 576px
        'max-w-2xl': size === '2xl', // 672px
        'max-w-none': size === 'full', // No max-width
      },

      // Padding variants
      {
        'px-0': padding === 'none',
        'px-4': padding === 'sm',
        'px-6': padding === 'md',
        'px-8': padding === 'lg',
      },

      className
    );

    return (
      <div ref={ref} className={containerStyles} {...props}>
        {children}
      </div>
    );
  }
);

Container.displayName = 'Container';

export { Container };
