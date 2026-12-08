# maskforge roadmap

This roadmap tracks shipped foundations separately from remaining product work. A checked item means the capability exists in the current development branch; it does not imply every browser/device interaction has received manual QA. The broader product direction, target data model, storage strategy, annotation provenance, semi-supervised workflow, and milestone exit criteria are documented in [the development plan](./development-plan.md).

## Milestone 0 — Foundation

- [x] Establish product identity and Foundry visual direction.
- [x] Create the repository and development-branch workflow.
- [x] Bootstrap React, TypeScript, and Vite.
- [x] Build the responsive full-width workspace dashboard that adapts to the available screen width.
- [x] Add GitHub Actions for TypeScript validation, production build, and isolated GitHub Pages deployments: production at `/maskforge/` and development/feature preview at `/maskforge/dev/`, each with a direct `/annotate` entry point.
- [ ] Add linting, formatting, and a contribution guide.

## Global image library and reusable datasets

- [x] Keep original image blobs in one global asset repository, independent of project/dataset membership.
- [x] Allow image assets to belong to multiple dataset collections without duplicating source blobs.
- [x] Allow datasets to be linked to multiple projects.
- [x] Isolate annotation records by project and image so a shared dataset does not share annotation edits or class palettes between projects.
- [x] Assign train/validation/test splits independently for each dataset membership.
- [x] Show dataset annotation coverage and vector class distribution independently for every linked project.
- [x] Import images directly into the global Image Library, add existing assets to reusable datasets without copying originals, remove dataset membership without deleting the global asset, and permanently delete global assets only through the explicit Image Library delete action.
- [x] Scan a selected dataset for missing or unreadable originals, metadata mismatches, broken previews, storage errors, and exact SHA-256 duplicates with progress and cancellation.
- [x] Validate project-scoped annotation presence, vector/polygon geometry and class references before dataset export.
- [x] Detect exact SHA-256 duplicate images assigned across train/validation/test splits.
- [x] Detect visually near-duplicate images with a thumbnail perceptual hash and surface cross-split leakage with per-image split correction.
- [x] Create immutable maskforge dataset snapshots containing original image bytes, SHA-256 checksums, dataset-scoped splits, linked-project class palettes and isolated annotation records.
- [x] Persist local export history and allow earlier snapshot bundles to be downloaded again.
- [x] Add project-scoped, split-aware YOLO detection/instance-segmentation and COCO detection/instance exports with strict geometry, class, bounds, original-file and task-compatibility validation.
- [x] Export semantic-segmentation datasets as split-aware image/PNG-mask packages with stable 8-bit class IDs, background value 0, vector rasterization, legacy raster-mask conversion, dimension/class validation, documented overlap handling and SHA-256 metadata; classification remains blocked pending image-level labels.

## Project management v1

- [x] Add a dedicated Projects workspace with search and active/archived views.
- [x] Create and edit project names, descriptions, and computer-vision task types.
- [x] Show per-project dataset and image counts with a direct dataset-manager entry.
- [x] Archive and restore projects without deleting their data.
- [x] Permanently delete a project and its datasets, image previews, original blobs, and image-keyed annotations in one IndexedDB transaction after an in-app confirmation dialog.
- [x] Duplicate projects with independent project, dataset, image, original-blob, and annotation identities.
- [x] Export and import complete portable project JSON backups, including original images, thumbnails, classes, and editable annotation records.
- [x] Show project annotation coverage and per-class annotation counts in a dedicated project-insights dialog.
- [x] Show per-dataset image totals, annotated-image counts, annotation-object counts, and coverage percentages in project insights.
- [x] Keep all project action icons inside one secondary-actions group with colour-only hover/focus feedback and no layout movement.

## Milestone 1 — Dataset foundation

- [x] Create and persist projects and datasets in IndexedDB.
- [x] Import multiple image files with format and size validation.
- [x] Generate WebP thumbnails in the browser.
- [x] Keep original image blobs separate from lightweight thumbnail/metadata records.
- [x] Add dataset image previews, metadata, and rejected-file feedback.
- [x] Define project, dataset, image, semantic class, and annotation record types.
- [x] Separate the global Image Library from reusable dataset collections.
- [x] Link one dataset to multiple projects without copying image blobs.
- [x] Assign per-dataset train, validation, and test splits.
- [x] Add dataset-level exact duplicate detection and source/preview integrity checks.
- [x] Show project-scoped annotation coverage and vector class counts in the Dataset workspace.
- [x] Add annotation geometry/class-reference readiness validation and exact-duplicate split-leakage checks.
- [x] Add task-specific readiness rules for object detection and segmentation; explicitly report classification as unsupported until image-level labels are modeled.
- [x] Add near-duplicate leakage checks with reviewable similarity groups and split correction controls.
- [x] Add immutable maskforge dataset snapshot manifests with source bytes, SHA-256 checksums, splits, linked-project palettes and isolated annotations.

- [x] Provide a compact in-studio keyboard shortcut reference modal and a minimal always-visible tool shortcut strip.

- [x] Navigate between dataset images with `Ctrl/⌘ + ←` and `Ctrl/⌘ + →`, saving the current annotation before switching.

## Milestone 2 — Annotation studio
- [x] Add a standalone `/annotate` entry point with direct image upload, a project-free quick workflow, local persistence, and the shared vector annotation/export studio.
- [x] Multi-select vectors with Ctrl/Cmd-click or marquee selection; drag and delete the selected group together, including modifier-click handling across macOS and Windows browsers. Highlight the corresponding object-instance rows for every selected vector and expose editable nodes/resize handles for every selected vector.
- [x] Copy selected vector groups with Ctrl/⌘+C and paste them into another image with Ctrl/⌘+V; retain the clipboard across image navigation and studio remounts in the same tab, scale the group to the target image while preserving relative spacing, preserve class mapping, keep the group in bounds, and create fresh vector and object-instance IDs in one undoable edit.
- [x] Close all open export/import format menus before opening the annotation preview dialog.
- [x] Confirm duplicate class-name merges in a Yes/No dialog; preserve the existing class identity and reassign annotations, instances, polygon records, and supported legacy mask labels project-wide.
- [x] Use a 4px on-canvas point marker and a visibly smaller 5px hollow-circle Point toolbar SVG icon.
- [x] Reduce the point annotation display size from 12px to 8px while keeping it screen-space consistent across zoom levels.
- [x] Clear selected-vector state and editing handles whenever switching from Select to another tool, including keyboard tool changes.
- [x] Prevent annotation-studio controls and panels from changing geometry on hover, focus, or press; keep menus and dialogs outside normal layout flow.
- [x] Keep the Show/Hide vectors control at a constant width across both states so the command bar does not shift when toggled.
- [x] Keep the annotation class sidebar at a 250px minimum width and prevent the class list from stretching its rows to fill available space.
- [x] Keep the current filename and image dimensions centered on the annotation studio header's horizontal midpoint across responsive layouts.
- [x] Share one editable class palette across every image in a project, including persistent per-class colors.
- [x] Rename project classes and delete a class only after confirmation, permanently removing its annotations and instances across the project.
- [x] Fullscreen annotation studio with a zoom-adjacent control and `F` keyboard shortcut.

### Vector-first architecture migration

- [x] Define canonical typed vector geometry for points, lines, polygons, rectangles, circles, and ellipses.
- [x] Add geometry validation, bounds calculation, translation, and native path tracing primitives.
- [x] Add vector hit-testing, topmost-object lookup, vertex updates, and an on-demand rasterization utility (not yet wired to the export UI).
- [x] Add a vector-object persistence field while preserving legacy records during staged migration.
- [x] Make vector objects the sole editable source of truth in the annotation canvas.
- [x] Replace raster-based selection, movement, deletion, and history with object-level operations.
- [x] Remove semantic/instance raster buffers from normal editor state and persistence for newly saved records.
- [x] Add portable vector-annotation JSON export.
- [x] Connect vector rasterization to explicit semantic-mask and instance-mask PNG export, including a class/instance mapping sidecar.
- [x] Add legacy raster import/conversion using exact-coverage vector rectangles; document that original primitive boundaries cannot be recovered.


- [x] Build a zoomable and pannable image viewport with source-pixel coordinate mapping.
- [x] Add native vector polyline, polygon, rectangle, circle, ellipse, and point annotation tools.
- [x] Keep point markers at a consistent 12px on-screen size across zoom levels, with a contrasting outline and selection ring; preserve a defined image-space radius for export.
- [x] Add polygon drawing with persisted vector vertices and closed paths.
- [x] Render vector objects directly over the read-only source image at every zoom level.
- [x] Add vector visibility, hit-tested selection, movement, deletion, and polygon/polyline vertex editing.
- [x] Add vector-object undo/redo and keyboard shortcuts.
- [x] Add resize handles for rectangles, circles, and ellipses.
- [x] Add explicit semantic and instance PNG export from vector geometry.
- [x] Consolidate the annotation UI into a canvas-first tool dock, in-canvas zoom controls, and a contextual command bar.
- [x] Center the floating tool dock vertically and constrain it to a 50px maximum width.
- [x] Replace freehand brush/eraser controls with compact geometric annotation tools.
- [x] Persist annotations locally and reload them when reopening an image.
- [x] Navigate to the previous or next image directly from the annotation studio header.
- [x] Add stable instance metadata linked to vector-created objects.
- [x] Define instance-level selection workflows for vector annotations.
- [x] Implement touch-pointer dragging and two-finger pinch zoom in the vector viewport. Physical-device QA remains outstanding.
- [x] Add Playwright Chromium browser tests for annotation drawing, selection, deletion, undo/redo, saving and image navigation.

- [x] Keep pointer-based Pan dragging responsive by applying captured movement deltas to the image offset.

## Milestone 3 — Assisted annotation

- [x] Define an architecture-neutral model provider contract, prediction types, raster-mask transport, and adapter lifecycle.
- [x] Add a model registry that verifies code, weights, training-data and runtime evidence; permissive adapters are the default and reviewed copyleft adapters require explicit opt-in.
- [x] Document model licensing policy, candidate evaluation gates, runtime boundaries, and lossless mask requirements.
- [ ] Verify exact SAM 2 checkpoint/data/runtime licenses before enabling additional integrations.
- [x] Validate the existing SAM 2.1 and YOLO26/YOLO11 browser inference paths; keep RF-DETR Seg out of the model shortlist after unsuccessful integration validation.
- [x] Add a repeatable adapter-level benchmark harness for initialization, inference latency, throughput, and output validation.
- [ ] Evaluate ONNX Runtime Web, WebGPU/WASM operator coverage, worker isolation, and model memory/latency.
- [ ] Implement and test browser inference adapters for the selected eligible checkpoints.
- [ ] Evaluate SAM 3 checkpoint access, Meta SAM License distribution obligations, detector/encoder export feasibility, and browser memory/runtime requirements before enabling it.
- [ ] Generate candidate masks with confidence and model/version/prompt provenance.
- [ ] Build an accept, reject, and edit review queue.
- [ ] Track human correction and suggestion quality.

- [x] Keep annotation format dropdowns mutually exclusive and use the concise “Import dataset (.zip)” label.

## Milestone 4 — Dataset AI Studio

- [x] Add a split-aware dataset preparation workspace with project-scoped workflow status summaries.
- [x] Add eligible YOLO batch inference adapters and cancellable job lifecycle.
- [x] Persist lossless prediction candidates with model/runtime/run/split provenance.
- [x] Add candidate mask previews, confidence advisories, accept/reject decisions, and Annotation Studio correction routing.

## Milestone 5 — Semi-supervised experiments

- [ ] Define labelled/unlabelled dataset splits.
- [ ] Add pseudo-label generation and confidence thresholds.
- [ ] Compare manual labels, pseudo-labels, and corrected predictions.
- [ ] Record experiment configuration and evaluation metrics.

## Milestone 6 — Export and portfolio polish

- [x] Export semantic masks and instance annotations in documented formats.
- [x] Export/import single-image vector annotations as CSV, maskforge JSON, COCO, YOLO detection/segmentation, Pascal VOC, LabelMe, CVAT, and Supervisely.
- [x] Export Pascal VOC XML, LabelMe JSON, CVAT for images XML, and Supervisely JSON.
- [x] Document geometry-loss behavior and preserve native maskforge geometry in extension metadata where available.
- [x] Preview vector annotations over the original image and inspect the same image's native JSON or CSV-style annotation rows before export.
- [x] Add format-specific dataset ZIP exports with source images, labels, metadata, configuration, and expected directory structures.
- [x] Add matching format-specific dataset archive imports for maskforge JSON, CSV, YOLO detection/segmentation, COCO, Pascal VOC, LabelMe, CVAT, and Supervisely.
- [x] Validate filename/dimension matching and confirm before replacing annotations; persist imported annotations as editable vectors.
- [ ] Add automated external-tool round-trip tests and strict schema validation against current target application releases.
- [x] Improve COCO interoperability with standard metadata, stable category references, and reconstructed object-instance records on import; manual external-tool COCO round-trip QA remains outstanding.
- [ ] Add a reproducible demo dataset and guided walkthrough.
- [ ] Add end-to-end tests and accessibility review.
- [ ] Publish architecture notes and a technical case study.
- [x] Use class-derived darker outlines for point dots and vector edit nodes; remove the redundant class-panel heading.
- [x] Add a subtle selected-vector mesh fill without changing annotation edge colors.


- [x] Bound annotation-studio top-bar groups and class/instance lists so content volume and responsive widths cannot unexpectedly expand the editor or sidebar; keep the object-instance heading in its own container above the independently scrolling instance buttons.


## Project management v1.1 — Image library

- [x] Add a project-wide image library spanning every dataset in a project.
- [x] Persist image workflow status independently of annotation geometry: unannotated, in progress, annotated, and needs review.
- [x] Derive a safe initial status for legacy images without marking existing geometry as complete.
- [x] Add filename search, dataset/status filters, and sorting by date, name, file size, and annotation count.
- [x] Show per-image dimensions, file size, annotation count, and thumbnail; open an image directly in Annotation Studio.
- [x] Download original image files without modifying the source.
- [x] Select or clear all images in the current filtered view without changing off-screen selections.
- [x] Inspect image metadata, workflow status, annotation timestamps, and per-class object counts in an image-details panel.
- [x] Add bulk status updates, cross-dataset moves that preserve image and annotation identities, and confirmed bulk deletion.
- [x] Keep image deletion atomic across image metadata, original blobs, annotations, and dataset image counts.
