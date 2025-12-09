# Tag Manager

> **Organize your browser tabs with Workspaces, Categories, and Tags.**

Tag Manager is a powerful browser extension that brings sanity to your browsing experience. By implementing a three-tier hierarchy (Workspaces > Categories > Tags), it helps you manage context switching, reduce memory usage, and keep your digital life organized.

This repository is a monorepo containing the browser extension and a web-based companion/prototyping app.

## 🚀 Key Features

- **🏷️ Tag Manager:** A unified interface to manage tags, assign them to tabs, and organize your content.
- **🗂️ Workspace Manager:** Group your tabs into distinct contexts (e.g., "Work", "Personal", "Research") to separate concerns and reduce clutter.
- **🔍 Advanced Tab Search:** Find any tab instantly using powerful filters (e.g., `term -exclude`), visual chips, and fuzzy search.
- **⚡ Smart Suggestions:** AI-powered tag recommendations based on URL patterns and page content.
- **💻 Developer Mode:** Tools for managing localhost paths and browser storage for web developers.

## 📂 Project Structure

This project uses [Turborepo](https://turbo.build/) to manage the following applications and packages:

- **`apps/extension`**: The browser extension (built with [WXT](https://wxt.dev/)).
- **`apps/web`**: A [Next.js](https://nextjs.org/) web application used for rapid prototyping of UI components and features.
- **`packages/core`**: Shared business logic, types, and services.
- **`packages/ui`**: Shared React components (Tailwind + DaisyUI).
- **`packages/config`**: Shared configurations (Tailwind, TypeScript, etc.).

## 📖 Documentation

- **[Getting Started](./docs/getting-started.md)**: Setup guide for developers.
- **[Project Overview](./docs/overview.md)**: Detailed breakdown of features, concepts, and UX.
- **[Architecture](./docs/architecture.md)**: Technical deep dive into the system design.
- **[Roadmap](./docs/roadmap.md)**: Current status and future plans.
- **[Quick Reference](./docs/quick-reference.md)**: Handy commands and tips.
- **[Changelog](./docs/changelog.md)**: History of changes.

## 🛠️ Quick Start

1.  **Install dependencies:**
    ```bash
    pnpm install
    ```

2.  **Run the extension in development mode (Chrome):**
    ```bash
    pnpm ext:dev:chrome
    ```
    This will build the extension and launch a dedicated Chrome instance with it installed.

3.  **Run the web prototype:**
    ```bash
    pnpm web:dev
    ```
    Open [http://localhost:3000](http://localhost:3000) to view the feature prototypes.

## 🧪 Prototyping

We use the web application (`apps/web`) to prototype complex UI interactions before moving them to the extension. You can find these prototypes in `apps/web/src/app/prototype`:
- **Tag Manager**: `/prototype/tag-manager`
- **Workspace Manager**: `/prototype/workspace-manager`

## 🤝 Contributing

Please read the [Roadmap](./docs/roadmap.md) to see what we are currently working on.

---

*Built with [WXT](https://wxt.dev/), [React](https://react.dev/), [Tailwind CSS](https://tailwindcss.com/), and [DaisyUI](https://daisyui.com/).*