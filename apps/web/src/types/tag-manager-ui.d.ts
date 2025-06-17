declare module '@tag-manager/ui' {
  import { ReactNode, ComponentProps, ElementType } from 'react';

  // Button component
  export interface ButtonProps {
    variant?: 'primary' | 'secondary' | 'outline' | 'ghost' | 'link';
    size?: 'sm' | 'md' | 'lg';
    asChild?: boolean;
    className?: string;
    children?: ReactNode;
    [key: string]: any;
  }
  export const Button: React.FC<ButtonProps>;

  // Input component
  export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
    className?: string;
  }
  export const Input: React.FC<InputProps>;

  // Dialog components
  export interface DialogProps {
    open?: boolean;
    onOpenChange?: (open: boolean) => void;
    children?: ReactNode;
  }
  export const Dialog: React.FC<DialogProps>;
  export const DialogTrigger: React.FC<{ children: ReactNode }>;
  export const DialogContent: React.FC<{ className?: string; children: ReactNode }>;
  export const DialogHeader: React.FC<{ children: ReactNode }>;
  export const DialogTitle: React.FC<{ children: ReactNode }>;
  export const DialogDescription: React.FC<{ children: ReactNode }>;
  export const DialogFooter: React.FC<{ children: ReactNode }>;
  export const DialogClose: React.FC<{ children: ReactNode }>;

  // Card components
  export interface CardProps {
    variant?: 'default' | 'elevated' | 'outline';
    className?: string;
    children?: ReactNode;
  }
  export const Card: React.FC<CardProps>;
  export const CardHeader: React.FC<{ className?: string; children: ReactNode }>;
  export const CardTitle: React.FC<{ className?: string; children: ReactNode }>;
  export const CardContent: React.FC<{ className?: string; children: ReactNode }>;
  export const CardBody: React.FC<{ className?: string; children: ReactNode }>;
  export const CardActions: React.FC<{ className?: string; children: ReactNode }>;

  // Badge component
  export interface BadgeProps {
    variant?: 'default' | 'secondary' | 'outline';
    className?: string;
    children?: ReactNode;
  }
  export const Badge: React.FC<BadgeProps>;

  // Switch component
  export interface SwitchProps extends React.InputHTMLAttributes<HTMLInputElement> {
    className?: string;
  }
  export const Switch: React.FC<SwitchProps>;

  // Checkbox component
  export interface CheckboxProps extends React.InputHTMLAttributes<HTMLInputElement> {
    className?: string;
  }
  export const Checkbox: React.FC<CheckboxProps>;

  // Layout components
  export interface ContainerProps {
    size?: 'sm' | 'md' | 'lg' | 'xl' | '2xl' | 'full';
    padding?: 'none' | 'sm' | 'md' | 'lg';
    className?: string;
    children?: ReactNode;
  }
  export const Container: React.FC<ContainerProps>;

  export interface StackProps {
    direction?: 'horizontal' | 'vertical';
    gap?: 'none' | 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl';
    align?: 'start' | 'center' | 'end' | 'stretch';
    justify?: 'start' | 'center' | 'end' | 'between' | 'around' | 'evenly';
    className?: string;
    children?: ReactNode;
  }
  export const Stack: React.FC<StackProps>;

  export interface GridProps {
    columns?: number;
    gap?: 'none' | 'xs' | 'sm' | 'md' | 'lg' | 'xl';
    className?: string;
    children?: ReactNode;
  }
  export const Grid: React.FC<GridProps>;
  export const GridItem: React.FC<{ span?: number; className?: string; children?: ReactNode }>;

  // Select component
  export interface SelectProps {
    className?: string;
    children?: ReactNode;
  }
  export const Select: React.FC<SelectProps>;

  // Tooltip component
  export interface TooltipProps {
    content: ReactNode;
    className?: string;
    children: ReactNode;
  }
  export const Tooltip: React.FC<TooltipProps>;

  // Alert component
  export interface AlertProps {
    variant?: 'default' | 'destructive';
    className?: string;
    children?: ReactNode;
  }
  export const Alert: React.FC<AlertProps>;

  // Theme selector
  export const ThemeSelector: React.FC;

  // Feature components
  export const ExtensionAppProvider: React.FC<{ children: ReactNode }>;
  export const useExtensionApp: () => any;

  // Utility functions
  export function cn(...inputs: any[]): string;
  export function createVariants<T>(config: any): (props: T) => string;
  export function focusRing(className?: string): string;
  export function generateTagColor(seed: string): string;
}
