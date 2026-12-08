<p align="center">
  <img src="../../../public/favicon.svg" alt="maskforge logo" width="64" height="64" />
</p>
<h1 align="center">maskforge</h1>
<p align="center"><strong>From Pixels to Intelligence.</strong></p>

---

# Overview page

## Purpose

Overview is the workspace landing page. It gives the user a concise snapshot of local work and routes them into the next task. It is a launchpad, not a second project manager, image browser, dataset editor, or annotation tool.

## Inputs

- Project records and their update timestamps.
- Dataset records and project-to-dataset links.
- Image metadata available in the current browser workspace.
- Browser storage usage/quota estimate, when supported.
- User actions such as create project, import images, search recent projects, or open another page.

## Current workflow

```mermaid
flowchart TD
    A[Open maskforge] --> B[Hydrate local IndexedDB workspace]
    B --> C{Workspace data loaded?}
    C -- No --> D[Show a recoverable load notice]
    C -- Yes --> E[Calculate workspace counts]
    E --> F[Show recent projects and storage snapshot]
    F --> G{Choose an action}
    G -- New project --> H[Create project]
    G -- Import images --> I[Import into selected or first project dataset]
    G -- Browse projects --> J[Open Projects]
    G -- Curate data --> K[Open Datasets]
    G -- Inspect assets --> L[Open Images]
    G -- Prepare model-assisted work --> M[Open Dataset AI Studio]
    G -- Training experiments --> N[Open Experiments placeholder]
    H --> F
    I --> K
```

## Responsibilities

### Implemented

- Load workspace records from IndexedDB.
- Display project, global image and dataset counts.
- Show recent projects with search.
- Create a project from the landing page.
- Import images into the selected project's existing dataset, creating a starter project/dataset when needed.
- Show browser storage estimates and user-facing import/load notices.
- Navigate to Projects, Datasets, Images, Dataset AI Studio and Experiments.

### Not owned by Overview

- Editing project task types or archiving projects — see [Projects](../projects/README.md).
- Curating reusable dataset membership and splits — see [Datasets](../datasets/README.md).
- Global asset inspection and image workflow statuses — see [Images](../images/README.md).
- Drawing labels or exporting annotations — see [Annotation Studio](../annotation-studio/README.md).

## Outputs

Overview produces navigation and creation actions. It does not produce a dataset, annotation, model, or experiment artifact itself.

## Dependencies and data

- UI entry point: `src/App.tsx`.
- Storage access: `src/storage/database.ts`.
- Data types: `src/features/datasets/types.ts`.
- Persistence is local to the current browser profile. It is not cloud sync or a multi-user workspace.

## Current status

- **Implemented:** landing page, project creation, workspace counts, recent-project search, image import entry point and navigation.
- **Partial:** the annotation metric is a placeholder; the dashboard does not yet calculate a complete annotation coverage summary.
- **Planned:** richer activity history, workspace-wide quality signals and configurable dashboard widgets.

## Product rule

Keep Overview lightweight. If an action requires a detailed management workflow, route the user to its owning page instead of adding a second implementation here.
