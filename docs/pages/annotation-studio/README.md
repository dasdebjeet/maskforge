<p align="center">
  <img src="../../../public/favicon.svg" alt="maskforge logo" width="64" height="64" />
</p>
<h1 align="center">maskforge</h1>
<p align="center"><strong>From Pixels to Intelligence.</strong></p>

---

# Annotation Studio

## Purpose

Annotation Studio is the human-authored labelling environment. It displays an original image and a vector overlay, allowing the user to create, inspect, select, reshape, move, classify, save and export annotations.

The editor is project-aware: the same image may be used by multiple projects, but each project maintains its own classes and annotation records.

## Entry points

- [Standalone `/annotate` user guide](../../annotate/README.md) — the primary operational guide for quick annotation and online/offline AI Assist.

- Open an image from the Images page or from a linked dataset's contents.
- Open the standalone `/annotate` route for a quick, project-free annotation workflow using a dedicated local quick project/dataset.

## Inputs

- Original image blob and image dimensions.
- Active project and its class catalogue (or the standalone quick workspace).
- Existing project + image annotation record, if present.
- User-created geometry and class/instance metadata.
- Optional supported annotation archive/import file.

## Current workflow

```mermaid
flowchart TD
    A[Choose an image] --> B[Resolve project and image context]
    B --> C[Load original image and existing vector annotations]
    C --> D[Fit viewport; zoom and pan]
    D --> E[Choose or create a semantic class]
    E --> F[Draw point, line, polygon, rectangle, circle or ellipse]
    F --> G[Select, move, resize or edit vertices]
    G --> H[Save vector geometry and metadata]
    H --> I{Continue editing or export?}
    I -- Continue --> E
    I -- Preview --> J[Inspect overlay, native JSON or CSV rows]
    I -- Export --> K[Choose annotation or mask format]
    K --> L[Generate portable output]
    L --> M[Return to Images / Datasets]
```

## Responsibilities

### Implemented

- Render original image pixels with a zoomable and pannable viewport.
- Map pointer interactions to source-image coordinates.
- Create point, polyline, polygon, rectangle, circle and ellipse vector objects.
- Select individual or multiple objects, move groups, edit supported vertices and resize supported shapes.
- Delete selected objects and use undo/redo for supported edits.
- Maintain semantic class metadata and object-instance metadata separately.
- Rename classes, delete classes with confirmation and merge duplicate class names with explicit confirmation.
- Navigate between images in the active project.
- Save project-specific vector annotation records to IndexedDB.
- Preview annotation overlays, native maskforge JSON and CSV-style annotation rows.
- Export/import supported per-image formats: maskforge JSON, CSV, COCO, YOLO detection, YOLO segmentation, Pascal VOC, LabelMe, CVAT for images and Supervisely.
- Explicitly generate semantic and instance PNG masks from vector geometry.
- Import/export supported dataset ZIP archives with source images, labels and metadata; archive import matches against images already present in the selected dataset and validates image identity before replacing annotations.

## Outputs

- Editable vector annotation records in source-image coordinates.
- Project-scoped classes and instance metadata.
- Explicit export files in supported annotation formats.
- Semantic/instance raster masks only when requested as export derivatives.

## Data model and ownership

- UI and editing engine: `src/features/annotation/AnnotationCanvas.tsx`.
- Geometry contract and operations: `vectorGeometry.ts` and `vectorOperations.ts`.
- Format adapters: `annotationFormats.ts` and `datasetArchiveFormats.ts`.
- Persistence: project + image annotation records in `src/storage/database.ts`.
- The original image remains unchanged. Vector annotations are the editable source of truth; raster masks are generated on demand for explicit export.

## Important behavior

- Semantic class identity and object instance identity are separate.
- Annotation data must be keyed by both project and image.
- A project-shared dataset must not imply shared annotation state.
- Geometry is stored in source-image coordinates so viewport zoom does not alter annotation meaning.
- Legacy raster-only annotations can be converted to exact-coverage rectangles, but their original freehand boundary cannot be reconstructed if it was never stored.

## Current status

- **Implemented:** vector-first editing, class/instance metadata, persistence, image navigation, history, previews and format import/export.
- **Needs QA:** external-tool round trips, touch interactions and physical-device gesture behavior.
- **Implemented:** single-image AI Assist integrations for SAM 2.1 Tiny, SAM 3, YOLO11n-seg, YOLO26n-seg and YOLOE-26n-seg. Model outputs must remain candidates until accepted or corrected by a person.
- **Planned:** dataset-level batch prediction, confidence-based review and training handoff; see the [model architecture and training guide](../../models/common/README.md).

## Product rule

The Annotation Studio creates labels; it does not silently change source images or promote unreviewed model predictions to ground truth.
