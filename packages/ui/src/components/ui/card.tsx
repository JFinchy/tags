'use client';

import { cva, type VariantProps } from 'class-variance-authority';
import * as React from 'react';
import { cn } from '../../lib/utils';

const cardVariants = cva('card', {
  defaultVariants: {
    variant: 'default',
    size: 'full',
    selected: false,
    selectedColor: 'primary',
    outlineColor: undefined,
  },
  variants: {
    variant: {
      default: '',
      bordered: 'card-bordered',
      compact: 'card-compact',
      side: 'card-side',
      glass: 'glass',
    },
    size: {
      sm: 'w-64',
      md: 'w-96',
      lg: 'w-[32rem]',
      full: 'w-full',
    },
    selected: {
      true: 'selected z-[1]', // z-index: 1 moved from CSS
    },
    selectedColor: {
      primary: '',
      secondary: '',
      accent: '',
      info: '',
      success: '',
      warning: '',
      error: '',
      neutral: '',
    },
    outlineColor: {
      primary: '',
      secondary: '',
      accent: '',
      info: '',
      success: '',
      warning: '',
      error: '',
      neutral: '',
    },
  },
  compoundVariants: [
    // Outline color variants (not selected)
    {
      outlineColor: 'primary',
      className: 'border border-primary',
    },
    {
      outlineColor: 'secondary',
      className: 'border border-secondary',
    },
    {
      outlineColor: 'accent',
      className: 'border border-accent',
    },
    {
      outlineColor: 'info',
      className: 'border border-info',
    },
    {
      outlineColor: 'success',
      className: 'border border-success',
    },
    {
      outlineColor: 'warning',
      className: 'border border-warning',
    },
    {
      outlineColor: 'error',
      className: 'border border-error',
    },
    {
      outlineColor: 'neutral',
      className: 'border border-neutral',
    },
    {
      selected: true,
      selectedColor: 'primary',
      className: 'border-2 border-primary',
    },
    {
      selected: true,
      selectedColor: 'secondary',
      className: 'border-2 border-secondary',
    },
    {
      selected: true,
      selectedColor: 'accent',
      className: 'border-2 border-accent',
    },
    {
      selected: true,
      selectedColor: 'info',
      className: 'border-2 border-info',
    },
    {
      selected: true,
      selectedColor: 'success',
      className: 'border-2 border-success',
    },
    {
      selected: true,
      selectedColor: 'warning',
      className: 'border-2 border-warning',
    },
    {
      selected: true,
      selectedColor: 'error',
      className: 'border-2 border-error',
    },
    {
      selected: true,
      selectedColor: 'neutral',
      className: 'border-2 border-neutral',
    },
  ],
});

export interface CardProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof cardVariants> {
  imageSrc?: string;
  imageAlt?: string;
  actions?: React.ReactNode;
  /**
   * If true, highlights the card as selected using DaisyUI border color
   */
  isSelected?: boolean;
  /**
   * Apply an outline with the specified DaisyUI theme color
   * Only applied when not selected (selected state takes precedence)
   */
  outline?:
    | 'primary'
    | 'secondary'
    | 'accent'
    | 'info'
    | 'success'
    | 'warning'
    | 'error'
    | 'neutral';
}

/**
 * Card component using DaisyUI styling with multiple variants
 *
 * @example
 * <Card variant="bordered">
 *   <CardBody>
 *     <CardTitle>Card Title</CardTitle>
 *     <p>Card content goes here</p>
 *   </CardBody>
 * </Card>
 */
const Card = React.forwardRef<HTMLDivElement, CardProps>(
  (
    {
      className,
      variant,
      size,
      imageSrc,
      imageAlt,
      actions,
      children,
      isSelected,
      selectedColor,
      outline,
      ...props
    },
    ref
  ) => {
    // Map isSelected to the selected variant prop for CVA
    const selected = isSelected || false;

    // Map outline to bordered for backward compatibility
    const effectiveVariant = variant === ('outline' as any) ? 'bordered' : variant;

    const cardClasses = cn(
      cardVariants({
        variant: effectiveVariant,
        size,
        selected,
        selectedColor: selected ? selectedColor : undefined,
        outlineColor: !selected && outline ? outline : undefined,
      }),
      // Add hover effect from CSS
      'hover:shadow-[0_4px_24px_0_rgba(80,80,110,0.1),0_0_0_2px_var(--tw-prose-invert-links,#a5b4fc)] transition-[box-shadow,border-color] duration-150',
      className
    );

    return (
      <div ref={ref} className={cardClasses} {...props}>
        {imageSrc && (
          <figure>
            <img src={imageSrc} alt={imageAlt || ''} />
          </figure>
        )}
        {children}
        {actions && <div className="card-actions justify-end">{actions}</div>}
      </div>
    );
  }
);

const CardBody = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn('card-body', className)} {...props} />
  )
);

const CardTitle = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn('card-title', className)} {...props} />
  )
);

const CardActions = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn('card-actions', className)} {...props} />
  )
);

const CardFooter = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn('mt-4 flex items-center', className)} {...props} />
  )
);

Card.displayName = 'Card';

CardBody.displayName = 'CardBody';

CardTitle.displayName = 'CardTitle';

CardActions.displayName = 'CardActions';

CardFooter.displayName = 'CardFooter';

// Aliases for backward compatibility

const CardContent = CardBody;

const CardHeader = CardTitle;

CardContent.displayName = 'CardContent';

CardHeader.displayName = 'CardHeader';

/**

 * Composite Card component with sub-components accessible via dot notation

 */

const Root = Object.assign(Card, {
  Body: CardBody,

  Title: CardTitle,

  Actions: CardActions,

  Content: CardContent,

  Header: CardHeader,

  Footer: CardFooter,
});

export { Root as Card, CardBody, CardTitle, CardActions, CardContent, CardHeader, CardFooter };
