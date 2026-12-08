<p align="center">
  <img src="../../../public/favicon.svg" alt="maskforge logo" width="64" height="64" />
</p>
<h1 align="center">maskforge</h1>
<p align="center"><strong>From Pixels to Intelligence.</strong></p>

---

# Datasets page

## Purpose

Datasets is the **Dataset Preparation & Quality Control** workspace. It assembles reusable collections of image assets for computer-vision tasks, manages each image's train/validation/test assignment, controls which projects can use a collection, and checks basic asset integrity.

It is intentionally different from Images:

- **Images** manages original assets and their metadata.
- **Datasets** decides which assets belong together for a particular ML task and how they are split.
- **Annotation Studio** creates the labels attached to images within a project context.

A dataset references images from the Image Library. It must not create another copy of the original image file.

## Automatic split assignment

- Dataset Contents includes an Auto split action for the selected collection.
- Default allocation is 80% Train, 10% Validation and 10% Test; whole-number ratios are editable and must total 100%.
- The preview uses largest-remainder rounding so every image is assigned exactly once, including small datasets.
- Optional shuffle uses a persisted random seed, making the generated ordering reproducible. Disabling shuffle preserves the current dataset image order.
- Applying a split replaces assignments only for the selected dataset membership; images shared with other datasets retain their other split values.
- The operation is committed atomically and records its ratio, shuffle and seed configuration on the dataset.

## Inputs

- Existing image assets from the global Image Library.
- Dataset name and optional description.
- Selected images to add to or remove from the collection.
- Train, validation, test or unassigned split choice for each dataset membership.
- Projects that should have access to the dataset.
- Original image blobs, thumbnails and metadata used by the health scanner.


## Page layout

The selected dataset workspace is arranged as a responsive two-column layout beneath the page title:

- **Main column (about 80%):** global dataset summary, collection overview and per-project annotation coverage, image contents with compact thumbnails and split controls, annotation readiness, and file-integrity health checks.
- **Sidebar (about 20%):** create-collection action, compact reusable collection cards, and project access controls for the selected collection.
- The sidebar moves below the main workspace on tablet and mobile widths. Existing section components and their styling are reused; the layout does not introduce a separate visual system.
- Creating a collection opens a modal for its name and optional description.

## Current workflow

This is the workflow the Dataset page supports in the current implementation.

```mermaid
flowchart TD
    A[Open Datasets] --> B[Load reusable dataset collections]
    B --> C{Any dataset exists?}
    C -- No --> D[Create dataset with name and description]
    C -- Yes --> E[Select an existing collection]
    D --> E
    E --> F[Add images from Image Library]
    F --> G[Store membership reference; do not copy original]
    G --> H[Assign Train / Validation / Test / Unassigned splits]
    H --> I[Review split distribution and collection totals]
    I --> J[Link one or more Projects]
    J --> K[Measure annotation coverage per linked project]
    K --> L[Review vector class distribution per project]
    K --> M[Open collection images in Annotation Studio]
    J --> V[Validate annotation readiness]
    V --> W{Missing labels or invalid annotations?}
    W -- Yes --> X[Fix labels, geometry or class references]
    X --> V
    I --> N[Run Dataset Health Check]
    N --> O{Integrity or split leakage findings?}
    O -- Yes --> P[Inspect missing files, duplicates or cross-split copies]
    P --> Q[Resolve source, membership or split issue]
    Q --> N
    O -- No --> R[Keep integrity report as a preparation result]
```

## Intended end-to-end dataset lifecycle

The next diagram is the product target, not a claim that every stage is already available inside this page.

```mermaid
flowchart TD
    A[Input: raw image files] --> B[Image Library: validate and store originals]
    B --> C[Create a dataset for one CV task]
    C --> D[Curate image membership]
    D --> E[Assign train / validation / test splits]
    E --> F[Link dataset to project]
    F --> G[Annotation Studio: create classes and labels]
    G --> H[Annotation readiness checks]
    H --> I[Dataset quality control]
    I --> J{Ready for export?}
    J -- No --> K[Fix missing labels, invalid geometry, duplicates or split leakage]
    K --> H
    J -- Yes --> L[Export dataset archive and manifest]
    L --> M[External training / evaluation pipeline]
    M --> N[Future: track experiment and model lineage]
```

## Responsibilities

### Implemented

- Create a reusable dataset with a name and optional description.
- Browse and select a collection from the compact collection cards in the Dataset Library sidebar.
- Add existing Image Library assets to a dataset without copying their original blobs.
- Remove an image from one dataset while keeping the global original asset.
- Assign per-dataset train, validation, test or unassigned splits.
- View collection image totals, storage size, split distribution and assignment percentage.
- View annotation coverage separately for each linked project, including labelled image counts, remaining unlabelled images and vector-object class distribution.
- Keep project annotation analytics isolated even when projects share the same dataset.
- Link a dataset to multiple projects and unlink a project without deleting the dataset.
- Open collection images in the project-specific Annotation Studio context.
- Run a cancellable dataset health scan with progress.
- Detect missing originals, unreadable originals, file-size mismatches, dimension mismatches, broken thumbnails, storage-read errors and exact SHA-256 duplicates.
- Identify exact byte-identical images assigned to different named splits in the same dataset.
- Validate linked-project annotations for missing labels, malformed or out-of-bounds vector/polygon geometry, and class references that do not match the project's class catalogue.
- Apply task-aware readiness rules: object detection requires area-based objects; semantic segmentation requires area geometry or semantic masks; instance segmentation requires instance IDs or instance masks. Classification is explicitly reported as unsupported until image-level class labels are represented in the annotation schema.
- Generate a readiness summary per linked project, including task type, labelled images, missing labels, invalid/out-of-bounds geometry, invalid class references, task-rule issues and unassigned split count.

### Not yet implemented on this page

- Near-duplicate or perceptual-hash leakage checks; current leakage detection covers exact SHA-256 duplicates only.
- Image-level classification labels and classification-specific readiness; the current annotation record stores object/region labels, not image-level class assignments.
- Immutable dataset versions and reproducible snapshots.
- A complete export-readiness gate that also requires a clean file-integrity scan, plus an export manifest directly from the Dataset workspace.
- Raster-only class distribution; raster masks currently contribute to annotation coverage but not vector class totals.
- Dataset deletion/archive lifecycle controls.

Dataset-wide format-specific archive export/import exists in the annotation/export workflow; it is not yet a complete Dataset-page readiness workflow. See [Annotation Studio](../annotation-studio/README.md).

## Outputs

The current Dataset page produces and maintains:

- Dataset metadata (name, description and timestamps).
- Image-to-dataset membership references.
- Per-dataset split assignments.
- Dataset-to-project access links.
- Collection counts and split summaries.
- Per-linked-project annotation coverage and vector class counts, calculated from project-scoped annotation records.
- A health report for the selected collection, including exact duplicate split-leakage findings.
- An annotation-readiness report scoped to every linked project.

The intended final output is a validated, reproducible training dataset containing source images, labels, class metadata, split definitions and an export manifest.

## Data ownership and dependencies

- UI: `src/features/datasets/DatasetWorkspace.tsx`.
- Health UI and scanner: `DatasetHealthPanel.tsx` and `datasetHealth.ts`.
- Types: `DatasetRecord`, `DatasetSplit`, `ProjectDatasetLink` and image membership metadata in `types.ts`.
- Persistence: `datasets`, `images`, `projectDatasetLinks` and project annotation stores in `src/storage/database.ts`.
- Original image blobs remain owned by the Image Library storage layer.
- Split assignment is keyed by dataset membership, not globally on the image.
- Annotation records are scoped to project + image, not dataset alone.

## Quality-control principles

1. Do not treat a successful file-integrity scan as proof that annotations are correct.
2. Do not mark a dataset training-ready until annotation, split and file-integrity checks all pass; the current annotation report is not yet a complete export gate.
3. Keep the test split isolated from training and pseudo-label selection.
4. Detect duplicate content across splits before claiming there is no data leakage.
5. Preserve the source image and all other dataset memberships when removing one membership.
6. Keep annotations isolated when the same dataset is linked to multiple projects.

## Current status

- **Implemented:** reusable collections, membership, split assignment, project access, basic asset health checks, project-scoped annotation coverage, vector geometry/class-reference validation and exact-duplicate split-leakage detection.
- **Partial:** class distribution currently counts vector objects; raster-only annotations contribute to coverage but not class totals. Raster class values, task-specific readiness and near-duplicate leakage are not validated.
- **Planned:** dataset versioning, a complete export-readiness gate and export manifest.
- **Needs QA:** shared membership, project linking/unlinking, split isolation, migrations and scan cancellation need browser verification.

## Product rule

The Dataset page should answer: **“Is this the right set of images for this ML task, are they organised correctly, and what still prevents this dataset from being trusted?”** It should not become a duplicate image gallery.
