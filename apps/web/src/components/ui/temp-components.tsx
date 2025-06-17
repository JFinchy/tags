"use client";

import React from "react";

// Temporary UI components to replace @tag-manager/ui imports
// These are simplified versions just to get the app working

export interface ContainerProps {
  children: React.ReactNode;
  className?: string;
  size?: string;
  padding?: string;
}

export const Container = ({ children, className = '', size = '', padding = '' }: ContainerProps) => (
  <div className={`container mx-auto ${padding || 'px-4'} ${size} ${className}`}>{children}</div>
);

export interface StackProps {
  children: React.ReactNode;
  className?: string;
  gap?: string;
}

export const Stack = ({ children, className = '', gap = 'gap-4' }: StackProps) => (
  <div className={`flex flex-col ${gap} ${className}`}>{children}</div>
);

export interface ButtonProps {
  children: React.ReactNode;
  className?: string;
  onClick?: React.MouseEventHandler<HTMLButtonElement>;
  variant?: string;
  size?: string;
  disabled?: boolean;
  type?: "button" | "submit" | "reset";
}

export const Button = ({ 
  children, 
  className = '', 
  onClick, 
  variant = 'primary', 
  size = 'md',
  disabled = false,
  type = "button"
}: ButtonProps) => {
  const variantClasses = variant === 'primary' 
    ? 'bg-blue-500 text-white hover:bg-blue-600 disabled:bg-blue-300' 
    : variant === 'secondary'
    ? 'bg-gray-200 text-gray-800 hover:bg-gray-300 disabled:bg-gray-100'
    : variant === 'outline'
    ? 'bg-transparent border border-gray-300 hover:bg-gray-50 disabled:opacity-50'
    : 'bg-gray-200 text-gray-800 hover:bg-gray-300';
    
  const sizeClasses = size === 'sm' 
    ? 'px-2 py-1 text-sm' 
    : size === 'lg' 
    ? 'px-6 py-3 text-lg' 
    : 'px-4 py-2';
  
  return (
    <button 
      className={`rounded-md transition-colors ${variantClasses} ${sizeClasses} ${className}`}
      onClick={onClick}
      disabled={disabled}
      type={type}
    >
      {children}
    </button>
  );
};

export interface InputProps {
  value: string;
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  placeholder?: string;
  type?: string;
  className?: string;
  name?: string;
  id?: string;
  disabled?: boolean;
}

export const Input = ({
  value,
  onChange,
  placeholder = '',
  type = 'text',
  className = '',
  name,
  id,
  disabled = false,
}: InputProps) => (
  <input
    type={type}
    value={value}
    onChange={onChange}
    placeholder={placeholder}
    className={`px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 ${className}`}
    name={name}
    id={id}
    disabled={disabled}
  />
);

// Dialog components
export interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: React.ReactNode;
}

export const Dialog = ({ open, onOpenChange, children }: DialogProps) => {
  if (!open) return null;
  
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div 
        className="fixed inset-0 bg-black/50" 
        onClick={() => onOpenChange(false)}
      />
      <div className="relative z-50 bg-white rounded-lg shadow-lg max-w-md w-full max-h-[85vh] overflow-auto">
        {children}
      </div>
    </div>
  );
};

export const DialogTrigger = ({ children }: { children: React.ReactNode }) => {
  return <>{children}</>;
};

export const DialogContent = ({ children }: { children: React.ReactNode }) => {
  return <div className="p-4">{children}</div>;
};

export const DialogHeader = ({ children }: { children: React.ReactNode }) => {
  return <div className="mb-4">{children}</div>;
};

export const DialogTitle = ({ children }: { children: React.ReactNode }) => {
  return <h2 className="text-xl font-semibold">{children}</h2>;
};

export const DialogDescription = ({ children }: { children: React.ReactNode }) => {
  return <p className="text-gray-500 mt-1">{children}</p>;
};

export const DialogFooter = ({ children }: { children: React.ReactNode }) => {
  return <div className="flex justify-end gap-2 mt-6">{children}</div>;
};

export const DialogClose = ({ children }: { children: React.ReactNode }) => {
  return <>{children}</>;
};

// Card components
export interface CardProps {
  children: React.ReactNode;
  className?: string;
}

export const Card = ({ children, className = '' }: CardProps) => (
  <div className={`rounded-lg border border-gray-200 shadow-sm bg-white overflow-hidden ${className}`}>
    {children}
  </div>
);

export const CardHeader = ({ children, className = '' }: CardProps) => (
  <div className={`p-4 border-b border-gray-200 ${className}`}>
    {children}
  </div>
);

export const CardTitle = ({ children, className = '' }: CardProps) => (
  <h3 className={`text-lg font-semibold ${className}`}>
    {children}
  </h3>
);

export const CardContent = ({ children, className = '' }: CardProps) => (
  <div className={`p-4 ${className}`}>
    {children}
  </div>
);

export const CardBody = CardContent;

export const CardActions = ({ children, className = '' }: CardProps) => (
  <div className={`p-4 pt-0 flex justify-end gap-2 ${className}`}>
    {children}
  </div>
);

// Badge component
export interface BadgeProps {
  children: React.ReactNode;
  variant?: string;
  className?: string;
}

export const Badge = ({ children, variant = 'default', className = '' }: BadgeProps) => {
  const variantClasses = variant === 'primary' 
    ? 'bg-blue-100 text-blue-800' 
    : variant === 'success' 
    ? 'bg-green-100 text-green-800'
    : variant === 'warning'
    ? 'bg-yellow-100 text-yellow-800'
    : variant === 'danger'
    ? 'bg-red-100 text-red-800'
    : 'bg-gray-100 text-gray-800';
  
  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${variantClasses} ${className}`}>
      {children}
    </span>
  );
};

// Checkbox component
export interface CheckboxProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
  className?: string;
  disabled?: boolean;
}

export const Checkbox = ({ 
  checked, 
  onChange, 
  label, 
  className = '',
  disabled = false
}: CheckboxProps) => (
  <label className={`flex items-center gap-2 ${className}`}>
    <input
      type="checkbox"
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
      className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
      disabled={disabled}
    />
    {label && <span className="text-sm">{label}</span>}
  </label>
);

// Switch component
export interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
  className?: string;
  disabled?: boolean;
}

export const Switch = ({ 
  checked, 
  onChange, 
  label, 
  className = '',
  disabled = false
}: SwitchProps) => (
  <label className={`flex items-center gap-2 ${className}`}>
    <div className="relative inline-flex items-center">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="sr-only"
        disabled={disabled}
      />
      <div 
        className={`w-11 h-6 rounded-full transition ${checked ? 'bg-blue-600' : 'bg-gray-200'} ${disabled ? 'opacity-50' : ''}`}
      >
        <div 
          className={`transform transition-transform w-5 h-5 rounded-full bg-white shadow-md ${checked ? 'translate-x-5' : 'translate-x-1'}`}
        />
      </div>
    </div>
    {label && <span className="text-sm">{label}</span>}
  </label>
);

// Utility functions
export const cn = (...classes: (string | undefined | null | boolean)[]) => {
  return classes.filter(Boolean).join(' ');
};

export const generateTagColor = () => {
  const colors = [
    "#4f46e5", // indigo
    "#16a34a", // green
    "#db2777", // pink
    "#ea580c", // orange
    "#0891b2", // cyan
    "#7c3aed", // violet
    "#ca8a04", // yellow
    "#be123c", // rose
    "#0284c7", // sky
    "#9333ea", // purple
  ];
  
  return colors[Math.floor(Math.random() * colors.length)];
};

export const createVariants = (baseClass: string, variants: Record<string, Record<string, string>>) => {
  return (props: Record<string, string> = {}) => {
    let className = baseClass;
    
    Object.entries(variants).forEach(([variantName, variantOptions]) => {
      const variantValue = props[variantName] || 'default';
      className += ' ' + (variantOptions[variantValue] || variantOptions.default || '');
    });
    
    return className;
  };
};

export const focusRing = "focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2";

// Grid components
export interface GridProps {
  children: React.ReactNode;
  className?: string;
  cols?: number | string;
  gap?: string;
}

export const Grid = ({ 
  children, 
  className = '', 
  cols = 1,
  gap = 'gap-4'
}: GridProps) => {
  const colsClass = typeof cols === 'number' 
    ? `grid-cols-${cols}` 
    : cols;
  
  return (
    <div className={`grid ${colsClass} ${gap} ${className}`}>
      {children}
    </div>
  );
};

export interface GridItemProps {
  children: React.ReactNode;
  className?: string;
  span?: number;
}

export const GridItem = ({ 
  children, 
  className = '',
  span
}: GridItemProps) => {
  const spanClass = span ? `col-span-${span}` : '';
  
  return (
    <div className={`${spanClass} ${className}`}>
      {children}
    </div>
  );
};

// ThemeSelector component (simplified)
export const ThemeSelector = () => {
  return (
    <div className="flex items-center gap-2">
      <button className="p-2 rounded-md bg-white border border-gray-200">
        Light
      </button>
      <button className="p-2 rounded-md bg-gray-800 text-white border border-gray-700">
        Dark
      </button>
    </div>
  );
};
