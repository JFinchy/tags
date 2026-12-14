import { type ClassValue, clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

/**
 * Utility function to merge Tailwind CSS classes safely
 * Combines clsx for conditional classes and tailwind-merge for deduplication
 */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * Create a component variant system with base classes and variants
 */
export function createVariants<T extends Record<string, Record<string, string>>>(config: {
  base: string;
  variants: T;
  defaultVariants?: {
    [K in keyof T]?: keyof T[K];
  };
}) {
  return function getVariantClasses(
    props?: {
      [K in keyof T]?: keyof T[K];
    } & {
      className?: string;
    }
  ) {
    const { className, ...variantProps } = props || {};

    // Start with base classes
    let classes = config.base;

    // Add variant classes
    Object.entries(config.variants).forEach(([variantKey, variantValues]) => {
      const selectedVariant =
        (variantProps as any)[variantKey] || config.defaultVariants?.[variantKey as keyof T];

      if (selectedVariant && variantValues[selectedVariant as string]) {
        classes += ` ${variantValues[selectedVariant as string]}`;
      }
    });

    // Merge with additional className
    return cn(classes, className);
  };
}

/**
 * Generate focus ring classes for accessibility
 */
export function focusRing(variant: 'default' | 'destructive' = 'default') {
  const base = 'focus:outline-none focus:ring-2 focus:ring-offset-2';
  const variants = {
    default: 'focus:ring-primary-500',
    destructive: 'focus:ring-error-500',
  };
  return `${base} ${variants[variant]}`;
}

/**
 * Get contrast color for text based on background
 */
export function getContrastColor(backgroundColor: string): string {
  // Simple contrast calculation - in a real app you might want a more sophisticated algorithm
  const hex = backgroundColor.replace('#', '');
  const r = parseInt(hex.substr(0, 2), 16);
  const g = parseInt(hex.substr(2, 2), 16);
  const b = parseInt(hex.substr(4, 2), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.5 ? '#000000' : '#ffffff';
}

/**
 * Format file size in human readable format
 */
export function formatFileSize(bytes: number): string {
  if (bytes === 0) return '0 Bytes';
  const k = 1024;
  const sizes = ['Bytes', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / k ** i).toFixed(2))} ${sizes[i]}`;
}

/**
 * Truncate text to specified length with ellipsis
 */
export function truncateText(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength)}...`;
}

/**
 * Generate tag colors in a deterministic way
 */
export function generateTagColor(tagName: string): string {
  const colors = [
    '#3b82f6', // blue
    '#22c55e', // green
    '#f59e0b', // yellow
    '#ef4444', // red
    '#8b5cf6', // purple
    '#06b6d4', // cyan
    '#f97316', // orange
    '#ec4899', // pink
    '#84cc16', // lime
    '#6366f1', // indigo
  ];

  // Simple hash function to get consistent color for tag name
  let hash = 0;
  for (let i = 0; i < tagName.length; i++) {
    const char = tagName.charCodeAt(i);
    hash = (hash << 5) - hash + char;
    hash = hash & hash; // Convert to 32bit integer
  }

  return colors[Math.abs(hash) % colors.length];
}

/**
 * Check if element is in viewport
 */
export function isInViewport(element: Element): boolean {
  const rect = element.getBoundingClientRect();
  return (
    rect.top >= 0 &&
    rect.left >= 0 &&
    rect.bottom <= (window.innerHeight || document.documentElement.clientHeight) &&
    rect.right <= (window.innerWidth || document.documentElement.clientWidth)
  );
}

/**
 * Keyboard navigation helper
 */
export function handleKeyboardNavigation(
  event: KeyboardEvent,
  options: {
    onEnter?: () => void;
    onSpace?: () => void;
    onEscape?: () => void;
    onArrowUp?: () => void;
    onArrowDown?: () => void;
    onArrowLeft?: () => void;
    onArrowRight?: () => void;
  }
) {
  const { key } = event;
  const handlers = {
    Enter: options.onEnter,
    ' ': options.onSpace,
    Space: options.onSpace,
    Escape: options.onEscape,
    ArrowUp: options.onArrowUp,
    ArrowDown: options.onArrowDown,
    ArrowLeft: options.onArrowLeft,
    ArrowRight: options.onArrowRight,
  };

  const handler = handlers[key as keyof typeof handlers];
  if (handler) {
    event.preventDefault();
    handler();
  }
}

/**
 * Debounce function to limit rapid function calls
 */
export function debounce<T extends (...args: any[]) => any>(
  func: T,
  wait: number
): (...args: Parameters<T>) => void {
  let timeout: NodeJS.Timeout;
  return (...args: Parameters<T>) => {
    clearTimeout(timeout);
    timeout = setTimeout(() => func(...args), wait);
  };
}
