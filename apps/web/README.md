# Tag Manager - Web Prototype

This Next.js application serves as a rapid prototyping environment for the **Tag Manager** browser extension. 

## 🎯 Purpose

Extension development can be slow due to build times and browser constraints. This web app allows us to:
1.  **Build UI components faster** with hot reloading.
2.  **Prototype complex features** (like the Workspace Manager and Tag Manager) in a controlled environment.
3.  **Showcase features** to stakeholders without requiring extension installation.

## 🛠️ Prototypes

The following prototypes are currently available:

-   **[Tag Manager](/prototype/tag-manager)**: The main interface for managing tags and tabs.
-   **[Workspace Manager](/prototype/workspace-manager)**: The dashboard for managing workspaces.

## 🚀 Getting Started

1.  **Install dependencies** (if you haven't already at the root):
    ```bash
    pnpm install
    ```

2.  **Run the development server:**
    ```bash
    pnpm web:dev
    ```
    *Or from this directory: `pnpm dev`*

3.  **Open the prototype:**
    Navigate to [http://localhost:3000](http://localhost:3000).

## 📦 Structure

-   `src/app/prototype`: Contains the pages for each feature prototype.
-   `src/components`: Shared components (often symlinked or imported from `@tag-manager/ui`).