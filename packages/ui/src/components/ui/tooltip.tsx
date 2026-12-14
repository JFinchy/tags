'use client';

import * as RadixTooltip from '@radix-ui/react-tooltip';
import type * as React from 'react';
import { cn } from '../../lib/utils';

export interface TooltipProps {
  content: React.ReactNode;
  children: React.ReactNode;
  side?: 'top' | 'right' | 'bottom' | 'left';
  delayDuration?: number;
  className?: string; // extra classes for content
}

/** Tooltip component using Radix primitives with DaisyUI styling */
export const Tooltip: React.FC<TooltipProps> = ({
  content,
  children,
  side = 'top',
  delayDuration = 200,
  className,
}) => {
  return (
    <RadixTooltip.Provider delayDuration={delayDuration}>
      <RadixTooltip.Root>
        <RadixTooltip.Trigger asChild>{children}</RadixTooltip.Trigger>
        <RadixTooltip.Portal>
          <RadixTooltip.Content
            side={side}
            className={cn(
              'tooltip text-sm px-2 py-1 rounded-md bg-base-200 text-base-content shadow',
              className
            )}
          >
            {content}
            <RadixTooltip.Arrow className="fill-base-200" />
          </RadixTooltip.Content>
        </RadixTooltip.Portal>
      </RadixTooltip.Root>
    </RadixTooltip.Provider>
  );
};
