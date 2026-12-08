<p align="center">
  <img src="../../../public/favicon.svg" alt="maskforge logo" width="64" height="64" />
</p>
<h1 align="center">maskforge</h1>
<p align="center"><strong>From Pixels to Intelligence.</strong></p>

---

# Images page

## Purpose

Images is the asset-management workspace for original image files. It lets users inspect, search, filter and manage image assets that are available to a project. The original image is stored once; thumbnails and metadata support fast browsing.

The Images page is not the dataset builder. It manages image assets and their per-project annotation workflow state, while [Datasets](../datasets/README.md) decides which assets belong to a collection and which split each membership uses.

## Inputs

- Image files imported from the user's device.
- Existing image assets and their metadata (filename, MIME type, byte size, dimensions, creation time and thumbnail).
- Dataset memberships and links for the selected project.
- Project-scoped annotation records and workflow status.

## Current workflow

```mermaid
flowchart TD
    A[Open Images] --> B[Resolve images available to active project]
    B --> C[Load thumbnails, metadata and annotation status]
    C --> D[Search filenames]
    D --> E[Filter by dataset and workflow status]
    E --> F[Sort the visible assets]
    F --> G{Choose an image action}
    G -- Inspect --> H[Open image details]
    G -- Annotate --> I[Open original in Annotation Studio]
    G -- Download --> J[Download original file]
    G -- Update status --> K[Set unannotated / in progress / annotated / needs review]
    G -- Bulk action --> L[Select visible assets and update status]
    G -- Delete --> M[Confirm permanent asset deletion]
    M --> N[Delete original, thumbnail and associated annotations]
    H --> O[Return to library]
    I --> P[Save project-specific annotation]
    J --> O
    K --> O
    L --> O
    N --> O
```

## Responsibilities

### Implemented

- Import image assets into browser storage.
- Browse thumbnails and image metadata.
- Search by filename.
- Filter by dataset and annotation workflow status.
- Sort by recent/oldest, filename, file size and annotation count.
- Open image details, including dimensions, file size, annotation count and status information.
- Download the original image without modifying it.
- Open an eligible image in Annotation Studio.
- Update per-project workflow status: unannotated, in progress, annotated or needs review.
- Select images in the current view and perform supported bulk status changes or confirmed deletion.

### Not owned by Images

- Creating reusable collections or assigning train/validation/test splits — see [Datasets](../datasets/README.md).
- Defining project task type or class catalogue — see [Projects](../projects/README.md).
- Creating or editing annotation geometry — see [Annotation Studio](../annotation-studio/README.md).

## Outputs

- Original image asset and its metadata/thumbnail.
- Search/filter/sort results for the current project context.
- Per-project image workflow status.
- Downloaded original files.
- Updated or deleted image records when the user explicitly requests those actions.

## Data ownership and dependencies

- UI: `src/features/projects/ProjectImageLibrary.tsx`.
- Ingestion: `src/features/datasets/imageIngestion.ts`.
- Persistence: `images` and original-image storage in `src/storage/database.ts`.
- Annotation lookup is project-aware. A status such as “annotated” or “needs review” describes the workflow state; it is not inferred as a quality guarantee from the mere existence of geometry.

## Important distinction: asset versus membership

An image asset is the original file and its stable identity. A dataset membership is a relationship between that asset and a dataset. Removing an image from one dataset should not be confused with deleting the original asset from the Image Library.

## Current status

- **Implemented:** project-context image browsing, import, metadata, search, filters, sorting, status updates, details, original download and confirmed deletion.
- **Partial:** a truly workspace-wide unassigned-asset view and richer global asset usage visibility need further product/UI work.
- **Needs QA:** verify that destructive deletion and project-specific status handling behave correctly when assets are shared across datasets and projects.

## Product rule

Never silently modify source pixels. Image editing and annotation are separate concerns; source files remain the immutable input to the annotation workflow.
