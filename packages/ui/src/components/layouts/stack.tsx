'use client';

import * as React from 'react';
import { cn } from '../../lib/utils';

export interface StackProps extends React.HTMLAttributes<HTMLDivElement> {
  direction?: 'vertical' | 'horizontal';
  gap?: 'none' | 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl';
  align?: 'start' | 'center' | 'end' | 'stretch';
  justify?: 'start' | 'center' | 'end' | 'between' | 'around' | 'evenly';
  wrap?: boolean;
  className?: string;
}

/**
 * Stack component for consistent spacing between child elements
 *
 * @example
 * <Stack direction="vertical" gap="md" align="center">
 *   <div>Item 1</div>
 *   <div>Item 2</div>
 *   <div>Item 3</div>
 * </Stack>
 */
const Stack = React.forwardRef<HTMLDivElement, StackProps>(
  (
    {
      direction = 'vertical',
      gap = 'md',
      align = 'stretch',
      justify = 'start',
      wrap = false,
      className,
      children,
      ...props
    },
    ref
  ) => {
    const stackStyles = cn(
      // Base flex styles
      'flex',

      // Direction
      {
        'flex-col': direction === 'vertical',
        'flex-row': direction === 'horizontal',
      },

      // Gap (spacing between children)
      {
        'gap-0': gap === 'none',
        'gap-1': gap === 'xs',
        'gap-2': gap === 'sm',
        'gap-4': gap === 'md',
        'gap-6': gap === 'lg',
        'gap-8': gap === 'xl',
        'gap-12': gap === '2xl',
      },

      // Align items (cross axis)
      {
        'items-start': align === 'start',
        'items-center': align === 'center',
        'items-end': align === 'end',
        'items-stretch': align === 'stretch',
      },

      // Justify content (main axis)
      {
        'justify-start': justify === 'start',
        'justify-center': justify === 'center',
        'justify-end': justify === 'end',
        'justify-between': justify === 'between',
        'justify-around': justify === 'around',
        'justify-evenly': justify === 'evenly',
      },

      // Wrap
      {
        'flex-wrap': wrap,
        'flex-nowrap': !wrap,
      },

      className
    );

    return (
      <div ref={ref} className={stackStyles} {...props}>
        {children}
      </div>
    );
  }
);

Stack.displayName = 'Stack';

export { Stack };
