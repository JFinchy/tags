# Claude Code Development Rules

## Project Context
Tag Management System - Browser extension and web app built with Turborepo monorepo architecture. Always check TASKS.md at session start for current progress and priorities.

## LLM Configuration
- **Primary LLM**: Claude Sonnet 4 (current model)
- **Backup LLMs**: GPT-4, Claude Haiku for lighter tasks
- **Task Management**: Integrated with Taskmaster CLI (`task-master` command)
- **Documentation Context**: Reference context 7 for up-to-date documentation

## Core Technologies & Stack
- **Monorepo**: Turborepo with PNPM workspaces
- **Frontend**: Next.js 15 (App Router), React 19.1.0, DaisyUI v5
- **Extension**: WXT framework for browser extensions
- **Styling**: Tailwind CSS 4 with DaisyUI components and shared design system
- **Language**: TypeScript 5.3+ (strict mode)
- **Linting**: Biome (replaces ESLint/Prettier)
- **Testing**: Playwright for E2E, Jest for unit tests

## Session Start Protocol (MANDATORY)
1. **Read TASKS.md completely** - understand current task, subtasks, and progress
2. **Check git status and current branch** - ensure on correct feature branch
3. **Verify dependencies** - run `pnpm install && pnpm build` if needed
4. **Use Taskmaster** - run `task-master list` or `task-master next` for task guidance

## Development Workflow
### Task Management with Taskmaster
- **Start sessions**: `task-master list` to see current tasks
- **Get next task**: `task-master next` for prioritized task with dependencies
- **Break down complex tasks**: `task-master expand --id=<id> --research`
- **Mark completed**: `task-master set-status --id=<id> --status=done`
- **Add new tasks**: `task-master add-task --prompt="<description>"`

### Component Development
- **Create 2-3 variants** for significant UI components (minimal, detailed, compact)
- **Build comparison pages** in web app (`/internal/components/`)
- **Use shared packages** - import from `@tag-manager/ui` and `@tag-manager/core`
- **Follow TypeScript-first** approach with interface definitions

### Architecture Patterns
```typescript
// Package imports (DO)
import { Button } from '@tag-manager/ui';
import { TabManager } from '@tag-manager/core';

// Relative imports (DON'T)
import { Button } from '../../../ui/button';
```

## Code Standards
### TypeScript Requirements
- **Strict mode enabled** - no `any` types allowed
- **Interface-first development** - define types before implementation
- **Type guards** for runtime validation
- **Comprehensive JSDoc** for all exported functions

### Error Handling Pattern
```typescript
export class TagManagerError extends Error {
  constructor(
    message: string,
    public code: string,
    public context?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'TagManagerError';
  }
}
```

### Component Props Pattern
```typescript
interface ComponentProps {
  variant?: 'minimal' | 'detailed' | 'compact';
  onAction?: (data: ActionData) => void;
  className?: string;
  // DaisyUI integration
  theme?: 'light' | 'dark' | 'cupcake' | 'business';
  size?: 'xs' | 'sm' | 'md' | 'lg';
  // Feature flags
  showAdvanced?: boolean;
  isDraggable?: boolean;
}
```

## Technology-Specific Guidelines

### Tailwind CSS & DaisyUI
- **Use shared design system** from `packages/config/tailwind.config.base.ts`
- **DaisyUI components**: Leverage semantic component classes (btn, card, modal, etc.)
- **Extension-specific adaptations** for popup/sidepanel constraints
- **Consistent spacing**: popup (400px), sidepanel (320px)
- **Design tokens**: DaisyUI themes, primary colors, workspace states, animations

### WXT Extension Development
- **Entry points**: popup.tsx, sidepanel.tsx, background.ts, content.tsx
- **Message passing** between contexts
- **Storage abstractions** through core package
- **Performance optimization** for <200ms popup load time

### Next.js Web App
- **App Router structure** with nested layouts
- **Server/client component separation**
- **Static generation** where possible
- **Performance budgets**: <2s initial load

## Build & Testing
### Commands
```bash
# Development
pnpm dev              # All apps
pnpm ext:dev          # Extension only
pnpm web:dev          # Web only

# Quality assurance
pnpm build            # Build all packages
pnpm lint             # Biome linting
pnpm type-check       # TypeScript validation
pnpm test             # Run all tests
```

### Git Workflow
- **Branch naming**: `feat/`, `fix/`, `refactor/`, `perf/`, `docs/`, `test/`, `chore/`
- **Commit format**: `type(scope): description` with business context
- **No commits without user request** - only when explicitly asked

## Performance Requirements
- Extension popup: <200ms load
- Web app initial: <2s load  
- Tab switching: <100ms response
- Search queries: <150ms response
- Extension bundle: <500KB total

## LLM Resource References
When working with core technologies, check `/docs/LLM_RESOURCES.md` for:
- **DaisyUI v5**: Component patterns and styling conflicts
- **Next.js v15**: App Router and React 19 compatibility
- **Tailwind CSS v4**: Utility classes and configuration
- **Turborepo**: Monorepo management and caching
- **WXT**: Extension development and manifest configuration

## Context 7 Integration
Reference context 7 documentation patterns:
- Up-to-date API documentation
- Best practices for current tech stack versions
- Security and performance guidelines
- Testing strategies and patterns

## Rule Optimization Notes
- **Focused prompting**: Essential rules only, reference external docs
- **Modular structure**: Break complex rules into referenced sections  
- **Action-oriented**: Specific, implementable guidance
- **Context-aware**: Leverage session context rather than repeating information

---
*Last Updated: 2024-01-22 | For questions: Check TASKS.md or create GitHub issue*