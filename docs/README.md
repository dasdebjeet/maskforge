<p align="center">
  <img src="../public/favicon.svg" alt="maskforge logo" width="64" height="64" />
</p>
<h1 align="center">maskforge</h1>
<p align="center"><strong>From Pixels to Intelligence.</strong></p>

---

# maskforge page documentation

This directory explains what each maskforge workspace page is responsible for, how data moves through it, what it consumes and produces, and which capabilities are implemented versus planned.

These documents are product and engineering references. They must be updated whenever a page's responsibility, data contract, or user workflow changes.

## Application at a glance

maskforge is a local-first, browser-based computer-vision data and annotation workspace. The pages are deliberately separated by responsibility:

| Page | Primary responsibility | Main output |
|---|---|---|
| [Overview](./pages/overview/README.md) | Workspace entry point and navigation | Project/data snapshot and entry into workflows |
| [Projects](./pages/projects/README.md) | Define and manage CV workspaces | Project configuration, task type, class context and project lifecycle |
| [Images](./pages/images/README.md) | Browse and manage original image assets in project context | Curated image assets and image workflow state |
| [Datasets](./pages/datasets/README.md) | Assemble reusable image collections and prepare their splits | Dataset membership, split assignments, project links and health report |
| [Annotation Studio](./pages/annotation-studio/README.md) | Create and maintain human-authored labels | Editable vector annotations and portable annotation exports |
| [Experiments](./pages/experiments/README.md) | Future model-training and evaluation workspace | Planned reproducible experiment records and metrics |

The standalone `/annotate` route opens the Annotation Studio in a quick, project-free workflow. It is documented with Annotation Studio because it uses the same editor with a separate quick-annotation data context.

## Primary user guides

- [Standalone Annotation Studio — `/annotate`](./annotate/README.md): main guide to the standalone editor, annotation workflow, AI Assist, online setup and offline use.
- [AI model guide](./models/README.md): comparison and individual guides for all five shipped models.
- [Common model architecture and training handoff](./models/common/README.md): shared asset, runtime, provenance and future training conventions.
- [Offline AI model setup](./offline-model-manager.md): local downloader and companion service details.

## End-to-end product workflow

The diagram below describes the intended user journey. It includes both current capabilities and future quality-control steps; page-specific READMEs identify which steps are available today.

```mermaid
flowchart TD
    A[Start in Overview] --> B[Create or choose a Project]
    B --> C[Import source images]
    C --> D[Images: store and inspect original assets]
    D --> E[Datasets: create a collection]
    E --> F[Add existing image assets]
    F --> G[Assign Train / Validation / Test splits]
    G --> H[Link Dataset to one or more Projects]
    H --> I[Open images in Annotation Studio]
    I --> J[Create classes and vector annotations]
    J --> K[Save project-specific annotations]
    K --> L[Dataset and annotation quality checks]
    L --> M{Ready for export?}
    M -- No --> N[Resolve missing images, labels or split issues]
    N --> L
    M -- Yes --> O[Export dataset archive or annotation format]
    O --> P[External model training / evaluation]
    P --> Q[Future: Experiments and model-assisted review]
```

## Data ownership and relationships

A key design rule is that an image's original file is stored once. Dataset membership and project access are relationships, not copies of the original image.

```mermaid
erDiagram
    PROJECT ||--o{ PROJECT_DATASET_LINK : accesses
    DATASET ||--o{ PROJECT_DATASET_LINK : shared_with
    IMAGE ||--o{ DATASET_IMAGE_MEMBERSHIP : included_in
    DATASET ||--o{ DATASET_IMAGE_MEMBERSHIP : contains
    PROJECT ||--o{ PROJECT_ANNOTATION : owns
    IMAGE ||--o{ PROJECT_ANNOTATION : annotated_as

    PROJECT {
      string id
      string name
      string taskType
      string description
    }
    DATASET {
      string id
      string name
      string description
    }
    IMAGE {
      string id
      string name
      blob original
      blob thumbnail
    }
    PROJECT_DATASET_LINK {
      string projectId
      string datasetId
    }
    DATASET_IMAGE_MEMBERSHIP {
      string imageId
      string datasetId
      string split
    }
    PROJECT_ANNOTATION {
      string projectId
      string imageId
      json classes
      json vectorObjects
    }
```

**Important boundaries**

- **Image Library owns original image assets.** Dataset membership must not duplicate original blobs.
- **Dataset owns collection membership and per-dataset split assignment.** The same image may appear in multiple datasets, with a different split in each dataset.
- **Project owns task context and annotation identity.** Annotations are scoped by project and image so sharing a dataset does not share annotation edits or class palettes between projects.
- **Annotation Studio owns the editing interaction.** It reads the original image and saves structured annotation records; raster masks are generated only for explicit export.
- **Experiments is a future consumer.** It must use a defined dataset/split and must not silently mutate trusted human annotations.

## Status language

Each page README uses these labels:

- **Implemented** — present in the current code path described by the document.
- **Partial** — a foundation exists, but the full workflow or validation is not complete.
- **Planned** — product direction only; do not present it as available UI.
- **Needs QA** — implementation exists, but manual browser/device verification is still required.

## Engineering references

- [AI Assist UI Engineering Guidelines](./ai-assist-ui-engineering-guidelines.md) — implementation principles, behavior-preservation rules, layout guidance, and verification checklist for AI Assist UI changes.

## Page references

- [Overview — README](./pages/overview/README.md)
- [Projects — README](./pages/projects/README.md)
- [Images — README](./pages/images/README.md)
- [Datasets — README](./pages/datasets/README.md)
- [Annotation Studio — README](./pages/annotation-studio/README.md)
- [Dataset AI Studio — README](./pages/ai-studio/README.md)
- [Experiments — README](./pages/experiments/README.md)

## Documentation maintenance checklist

When adding or changing a page:

1. Keep one README in that page's documentation folder.
2. State the page's single primary responsibility and explicit non-responsibilities.
3. Add or update a Mermaid flowchart for input, processing, decisions, failure paths and output.
4. Document the real data stores and ownership boundaries.
5. Separate implemented behavior from partial and planned behavior.
6. Link dependencies to the relevant page READMEs.
7. Update this index and the root README when a page is added or renamed.
8. Update the changelog for meaningful documentation or workflow changes.

Do not draw a planned capability in the "current workflow" diagram as though it is already shipped.
