import './index.css';

export { DeveloperModeContent } from './components/features/developer-mode/DeveloperModeContent';
// Feature components
export { ExtensionAppProvider, useExtensionApp } from './components/features/ExtensionAppProvider';
export { TabSearchContent } from './components/features/tab-search/TabSearchContent';
export { TagManagerContent } from './components/features/tag-manager/TagManagerContent';
export { WorkspaceManagerContent } from './components/features/workspace-manager/WorkspaceManagerContent';
export type { ContainerProps } from './components/layouts/container';
// Layout components
export { Container } from './components/layouts/container';
export { Grid, GridItem } from './components/layouts/grid';
export type { StackProps } from './components/layouts/stack';
export { Stack } from './components/layouts/stack';
export { UnifiedModalLayout } from './components/layouts/UnifiedModalLayout';
// Modals
export * from './components/modals/index';
// Temporarily disabled due to dependency issues
// export * from './components/features/TagManagerSidePanel';
export { Alert, type AlertProps } from './components/ui/alert';
export type { BadgeProps } from './components/ui/badge';
export { Badge } from './components/ui/badge';
// TypeScript type exports
export type { ButtonProps } from './components/ui/button';
// Base UI components
export { Button } from './components/ui/button';
export type { CardProps } from './components/ui/card';
export {
  Card,
  CardActions,
  CardBody,
  CardContent,
  CardHeader,
  CardTitle,
} from './components/ui/card';
export { Checkbox, type CheckboxProps } from './components/ui/checkbox';
export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from './components/ui/dialog';
export type { InputProps } from './components/ui/input';
export { Input } from './components/ui/input';
export { Modal } from './components/ui/modal';
export { Select, type SelectProps } from './components/ui/select';
export type { SwitchProps } from './components/ui/switch';
export { Switch } from './components/ui/switch';
export { ThemeSelector } from './components/ui/theme-selector';
export { Tooltip, type TooltipProps } from './components/ui/tooltip';
// Contexts
export { TagManagerProvider, useTagManager } from './contexts/TagManagerContext';
// Hooks
export { useDomainEmoji, useSimpleDomainEmoji } from './hooks/useDomainEmoji';
// Utilities
export { cn, createVariants, focusRing, generateTagColor } from './lib/utils';
