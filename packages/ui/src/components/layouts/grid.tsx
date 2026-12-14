'use client';

import * as React from 'react';
import { cn } from '../../lib/utils';

export interface GridProps extends React.HTMLAttributes<HTMLDivElement> {
  columns?: 1 | 2 | 3 | 4 | 5 | 6 | 12 | 'auto' | 'fit';
  gap?: 'none' | 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl';
  responsive?: {
    sm?: 1 | 2 | 3 | 4 | 5 | 6 | 12;
    md?: 1 | 2 | 3 | 4 | 5 | 6 | 12;
    lg?: 1 | 2 | 3 | 4 | 5 | 6 | 12;
    xl?: 1 | 2 | 3 | 4 | 5 | 6 | 12;
  };
  className?: string;
}

export interface GridItemProps extends React.HTMLAttributes<HTMLDivElement> {
  colSpan?: 1 | 2 | 3 | 4 | 5 | 6 | 12 | 'full';
  rowSpan?: 1 | 2 | 3 | 4 | 5 | 6;
  colStart?: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12;
  className?: string;
  children: React.ReactNode;
}

/**
 * Grid component for creating responsive grid layouts
 *
 * @example
 * <Grid columns={3} gap="md" responsive={{ sm: 1, md: 2, lg: 3 }}>
 *   <GridItem>Content 1</GridItem>
 *   <GridItem colSpan={2}>Content 2</GridItem>
 *   <GridItem>Content 3</GridItem>
 * </Grid>
 */
const Grid = React.forwardRef<HTMLDivElement, GridProps>(
  ({ columns = 1, gap = 'md', responsive, className, children, ...props }, ref) => {
    const gridStyles = cn(
      // Base grid
      'grid',

      // Column configurations
      {
        'grid-cols-1': columns === 1,
        'grid-cols-2': columns === 2,
        'grid-cols-3': columns === 3,
        'grid-cols-4': columns === 4,
        'grid-cols-5': columns === 5,
        'grid-cols-6': columns === 6,
        'grid-cols-12': columns === 12,
        'grid-cols-[repeat(auto-fit,minmax(0,1fr))]': columns === 'auto',
        'grid-cols-[repeat(auto-fit,minmax(250px,1fr))]': columns === 'fit',
      },

      // Gap configurations
      {
        'gap-0': gap === 'none',
        'gap-1': gap === 'xs',
        'gap-2': gap === 'sm',
        'gap-4': gap === 'md',
        'gap-6': gap === 'lg',
        'gap-8': gap === 'xl',
        'gap-12': gap === '2xl',
      },

      // Responsive columns
      responsive && {
        [`sm:grid-cols-${responsive.sm}`]: responsive.sm,
        [`md:grid-cols-${responsive.md}`]: responsive.md,
        [`lg:grid-cols-${responsive.lg}`]: responsive.lg,
        [`xl:grid-cols-${responsive.xl}`]: responsive.xl,
      },

      className
    );

    return (
      <div ref={ref} className={gridStyles} {...props}>
        {children}
      </div>
    );
  }
);

Grid.displayName = 'Grid';

/**
 * GridItem component for individual grid items with span controls
 */
const GridItem = React.forwardRef<HTMLDivElement, GridItemProps>(
  ({ colSpan = 1, rowSpan = 1, colStart, className, children, ...props }, ref) => {
    const itemStyles = cn(
      // Column span
      {
        'col-span-1': colSpan === 1,
        'col-span-2': colSpan === 2,
        'col-span-3': colSpan === 3,
        'col-span-4': colSpan === 4,
        'col-span-5': colSpan === 5,
        'col-span-6': colSpan === 6,
        'col-span-12': colSpan === 12,
        'col-span-full': colSpan === 'full',
      },

      // Row span
      {
        'row-span-1': rowSpan === 1,
        'row-span-2': rowSpan === 2,
        'row-span-3': rowSpan === 3,
        'row-span-4': rowSpan === 4,
        'row-span-5': rowSpan === 5,
        'row-span-6': rowSpan === 6,
      },

      // Column start
      colStart && {
        'col-start-1': colStart === 1,
        'col-start-2': colStart === 2,
        'col-start-3': colStart === 3,
        'col-start-4': colStart === 4,
        'col-start-5': colStart === 5,
        'col-start-6': colStart === 6,
        'col-start-7': colStart === 7,
        'col-start-8': colStart === 8,
        'col-start-9': colStart === 9,
        'col-start-10': colStart === 10,
        'col-start-11': colStart === 11,
        'col-start-12': colStart === 12,
      },

      className
    );

    return (
      <div ref={ref} className={itemStyles} {...props}>
        {children}
      </div>
    );
  }
);

GridItem.displayName = 'GridItem';

export { Grid, GridItem };
