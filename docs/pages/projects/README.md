<p align="center">
  <img src="../../../public/favicon.svg" alt="maskforge logo" width="64" height="64" />
</p>
<h1 align="center">maskforge</h1>
<p align="center"><strong>From Pixels to Intelligence.</strong></p>

---

# Projects page

## Purpose

Projects define the computer-vision task context in which annotation work is performed. A project records the task type, description, class catalogue and lifecycle state, and provides access to the datasets and images used by that task.

A project is not a container that owns a private copy of every image. It can access reusable datasets through project-dataset links.

## Inputs

- Project name and description.
- Computer-vision task type: object detection, instance segmentation, semantic segmentation or classification.
- Existing project records.
- Dataset links and image/annotation metadata for project insights.
- User decisions to edit, archive, restore, duplicate, back up or delete a project.

## Current workflow

```mermaid
flowchart TD
    A[Open Projects] --> B[Load project records]
    B --> C[Search or filter Active / Archived]
    C --> D{Choose project action}
    D -- Create --> E[Enter name, description and task type]
    D -- Edit --> F[Update project metadata]
    D -- Archive --> G[Mark project archived; retain data]
    D -- Restore --> H[Return archived project to active]
    D -- Insights --> I[Calculate annotation and per-dataset statistics]
    D -- Backup / duplicate --> J[Create portable or independent project copy]
    D -- Delete --> K[Show explicit confirmation]
    K --> L{Confirm deletion?}
    L -- No --> C
    L -- Yes --> M[Delete project-owned records and dependent data]
    E --> N[Save to IndexedDB]
    F --> N
    G --> N
    H --> N
    I --> O[Display project insights]
    J --> P[Download or restore project data]
    M --> Q[Refresh workspace]
    N --> Q
    Q --> C
```

## Responsibilities

### Implemented

- Create and edit project names and descriptions.
- Select a computer-vision task type.
- Search projects and switch between active and archived views.
- Archive and restore projects without treating archive as deletion.
- Open the linked project's Datasets or Images context.
- View project actions, including project insights and available portability actions.
- Confirm destructive deletion in an in-app dialog.
- Derive annotation coverage and per-dataset statistics from project-scoped annotation records.

### Not owned by Projects

- Storing the original image asset — see [Images](../images/README.md).
- Defining collection membership and train/validation/test assignment — see [Datasets](../datasets/README.md).
- Editing individual shapes — see [Annotation Studio](../annotation-studio/README.md).
- Training models or comparing experiment runs — see [Experiments](../experiments/README.md).

## Outputs

- Project metadata and task configuration.
- Project lifecycle state (active or archived).
- Project-to-dataset access relationships, managed through the Dataset workspace.
- Project-level insight summaries and portable project backup/duplicate operations where available.

## Data ownership and dependencies

- UI: `src/features/projects/ProjectManagement.tsx` and `ProjectActions.tsx`.
- Records: `ProjectRecord` in `src/features/datasets/types.ts`.
- Persistence and project-scoped annotation queries: `src/storage/database.ts`.
- Annotation identity is scoped to project + image. Two projects can use the same image asset without sharing annotation edits or class palettes.

## Safety rules

- Archive must preserve project data.
- Permanent deletion must be explicit and clearly explain the scope.
- A project link to a reusable dataset is not equivalent to ownership of the dataset's original image blobs.
- A portable backup is a user-controlled file, not a cloud backup.

## Current status

- **Implemented:** project lifecycle, task configuration, search, archive/restore, insights and project portability actions.
- **Needs QA:** shared-dataset behavior, backup/restore integrity and destructive-operation edge cases should be verified in browser testing.
- **Planned:** collaboration, permissions, cloud sync and project activity history.

## Product rule

Project-level annotation state must never leak into another project merely because both projects reference the same dataset or image.
