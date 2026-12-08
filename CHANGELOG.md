# Changelog

## Unreleased

- Add a split-aware Dataset AI Studio foundation with project-scoped image workflow summaries and links back to dataset management and Annotation Studio.

# Changelog

## Unreleased
- Add a dedicated `/annotate` user guide covering annotation workflows, local and GitHub Pages asset delivery, online setup, offline caching, troubleshooting and data safety. Add individual guides and a comparison table for all five shipped AI Assist models, plus shared model/training artifact conventions. Standardize every README with the centered MaskForge logo and brand header.
- Add SAM 3 to the planned model evaluation list for text, exemplar and visual-prompt concept segmentation; keep it unavailable until checkpoint access, Meta SAM License review and browser inference validation are complete.
- Remove the non-working RF-DETR Seg option, its ONNX worker and review component, and its model-catalog entry from AI Assist.
- Limit planned model additions to YOLOE-26n-seg and FastSAM-s, pending browser-inference and licensing validation.
- Move the single-image raster-mask editing controls into the floating AI Assist toolkit under a dedicated Raster Mask Editing section, removing the separate canvas toolbar.
- Add single-image raster-mask selection, pixel-preserving move/delete, brush/erase refinement, and independent raster-mask undo/redo controls in Annotation Canvas.
- Move AI Assist to a topbar trigger that opens a draggable floating toolkit over the annotation canvas. Add in-toolkit foreground, background and box prompt modes, status, backend and mask-score details while keeping the canvas prompt overlay aligned with zoom and pan.

### Added
- Add first-class native raster-mask annotations for accepted SAM 2.1 predictions. Persist source-sized mask bytes, class/instance identity and model provenance in image annotation records; render class-coloured overlays in Annotation Studio and preserve masks across project class merge/delete operations.
- Add an in-editor SAM 2.1 assisted-annotation panel that runs the existing worker against the project's stored original image, supports foreground/background points and box prompts, previews raster masks, and saves provenance-rich pending candidates. Add per-candidate accept/reject review actions while keeping candidate masks separate from trusted annotations.
- Add a separate IndexedDB model-prediction store and a reviewable candidate contract carrying project/image scope, model/version/runtime provenance, prompt inputs, and pending/accepted/rejected/corrected states. Preserve raster masks and original model output independently from trusted annotations.
- Add an isolated BiSeNet face-parsing browser experiment at `/sam2-lab?mode=face-parsing`. Users supply a local ONNX checkpoint; inference runs in a worker with WebGPU/WASM fallback, square source-resolution crop selection, and a composite facial mask that excludes neck, hair, clothing and background classes. Document the upstream model and training-data licensing caveat; no weights are bundled and no annotations are persisted.

### Fixed
- Publish a direct-access GitHub Pages fallback for `/sam2-lab`, so opening or refreshing the experimental route does not return 404.

### Added
- Add an isolated SAM 2.1 Tiny browser lab at `/sam2-lab` with worker-based ONNX inference, WebGPU-first/WASM-fallback session loading, point and box prompts, mask preview, and basic latency reporting. Model files and ONNX Runtime are loaded on demand; this is a feasibility experiment and does not write annotations.

### Added
- Add a repeatable model-adapter benchmark harness reporting initialization time, inference latency percentiles, throughput, and invalid prediction counts.

### Improved
- Align the development plan with the permissive-core/optional-copyleft policy and remove duplicate browser-inference planning.

### Improved
- Adopt a permissively licensed maskforge core with optional, explicitly reviewed copyleft model integrations; distinguish software licenses from training-data/content terms.
- Add an explicit copyleft opt-in to model adapter registration and list Ultralytics YOLO as an optional AGPL candidate pending exact checkpoint, dataset, runtime and integration review.
- Record the upstream license review for RF-DETR Seg and SAM 2, while keeping candidates blocked until outstanding dataset/runtime terms are verified.

### Added
- Establish a model-provider foundation with architecture-neutral adapter contracts, prediction metadata, source-sized raster-mask transport, and license checks covering code, weights, training data, and runtime terms.
- Document model integration policy, RF-DETR Seg, SAM 2 and optional Ultralytics YOLO evaluation candidates, runtime/benchmark gates, and lossless mask handling.

### Fixed
- Avoid redrawing the source image on every vector drag frame, improving annotation selection and movement responsiveness.
- Cache immutable vector geometry bounds for repeated topmost-object hit tests.
- Close polygons when the user clicks near the starting vertex or presses Enter; remove duplicate adjacent and terminal vertices before saving polygon geometry.


### Improved
- Add Playwright Chromium browser coverage for core Annotation Studio drawing, selection, deletion, undo/redo, saving and multi-image navigation.
- Reworked the Dataset sidebar panels with a cleaner card hierarchy, readable collection rows, aligned project access controls, and consistent responsive spacing.
- Refined all three Dataset sidebar panels (Create Dataset, Dataset Library, and Project Access) with consistent spacing, hierarchy, compact collection cards, and responsive controls.
- Keep the Dataset workspace's 70/30 main/sidebar split through laptop widths, stacking the sidebar only below 820px.

### Improved
- Set the Project Management search field to a consistent 34px height and reorganise project-card actions into a clear guided workflow, resource links, and separated management tools.
- Restyle the guided Open Studio action as a subtle text link with a refined arrow treatment.

### Improved
- Refine the guided annotation workspace action and add clear pen-tool iconography to per-image Annotate actions.
- Add Select all / Clear selection for the currently visible Image Library results in Dataset preparation, and align dataset secondary and danger actions to a 35px minimum height.
- Refine the guided annotation step with a clear workspace call-to-action, aligned dataset summary, and consistent image rows without scattered navigation arrows.
- Add a prominent Open Annotation Studio action to guided project setup and concise per-image Annotate actions, both opening the existing project- and dataset-scoped annotation flow.

### Improved
- Add a Select all / Clear selection control to the Guided Project Setup dataset image picker, with an end-to-end regression test for bulk selection.

### Added
- Add a resumable five-step Guided Project Setup modal that configures the project task, imports assets into the global Image Library, prepares a linked dataset, opens Annotation Studio, and leads into dataset validation and export.


### Changed
- Establish a required feature-to-release lifecycle: validate locally, pass PR checks, verify the development preview, then promote through a release PR and smoke-test production. Run Annotation Studio Chromium tests on pull requests targeting `main` or `development`.

### Documentation
- Document branch strategy, validation expectations, preview/production verification, PR checklist, and accurate test/deployment reporting in `docs/development-workflow.md`.


### Added
- Add collection rename and delete actions. Deleting a collection removes its project links, split assignments and saved snapshots while preserving global image originals and memberships in other collections.


### Changed
- Extend responsive behaviour across the full application: dashboard, project workspace, datasets, image library, placeholder views, standalone annotation entry, annotation canvas, class panel, tool dock, export menus, and dialogs. Add large-screen layouts, tablet reflow, narrow-phone handling, landscape optimisations, safe-area support, and touch-friendly targets.
- Keep every dashboard project card visible at tablet widths; reflow annotation classes beside the canvas on desktop and below it on tablet/mobile.



### Added
- Add an in-page Dataset Help guide covering collection setup, image management, project linking, split assignment, health and annotation validation, and supported export workflows.

- Lock background document scrolling whenever an accessible modal is open, preserving the previous page position when it closes.
- Expand the Dataset gallery for large desktop displays and tune tablet sizing while retaining viewport-aware mobile and short-landscape layouts.

- Display the full Dataset gallery as compact image cards and apply the shared theme-matched scrollbar styling across the application.
- Make the Dataset gallery modal adapt to narrow, short, and landscape viewports. Render only the number of Dataset image cards that fit in two measured rows, with the remaining images available in the full gallery.
- Fit Dataset preview and gallery card columns to the available container width, including narrow mobile layouts and larger tablet/desktop viewports.

### Added
- Limit Dataset Contents to a four-image preview and add a scrollable full-gallery modal with image search and split filters. Reuse the existing Dataset image-row layout and controls in the modal, including split assignment, opening an image in Annotation Studio, and removing an image from the dataset.

### Improved
- Reorder Dataset workspace panels into the preparation workflow: Health Check, Annotation Readiness, Reproducible Snapshot, then Training Dataset Exports.

### Added
- Add project-scoped YOLO and COCO dataset ZIP exports from the reusable Dataset workspace. Exports use saved Train/Validation/Test assignments, preserve project-specific class palettes, write split-specific image/label or COCO annotation files, include SHA-256 metadata, and block unsupported task types, missing originals, invalid geometry/class references, out-of-bounds objects, raster-only masks and missing instance IDs.
- Add semantic-segmentation dataset ZIP exports with split-matched source images and opaque grayscale-equivalent RGB PNG masks. Rasterize vector regions using stable project class values, convert supported legacy raster masks, reserve pixel value 0 for background, validate dimensions/class IDs/geometry, and include class mapping, overlap policy and SHA-256 metadata.

### Added
- Add immutable maskforge Dataset Snapshot v1 exports with embedded original images, SHA-256 checksums, dataset-scoped split assignments, linked-project class palettes and project-isolated annotations. Persist snapshot bundles in IndexedDB export history and allow prior snapshots to be downloaded again. Block export while images remain unassigned and stop packaging if any original is missing.


### Added
- Add task-aware dataset annotation validation for object detection, semantic segmentation and instance segmentation, including image-boundary checks, per-project findings and an explicit classification-schema limitation.

### Added
- Add automatic dataset split assignment with editable Train/Validation/Test ratios, seeded optional shuffling, largest-remainder image-count allocation, a live preview, and an atomic apply that updates only the selected dataset membership.

### Improved
- Simplify the Dataset creation card by using a database icon and distinct heading/CTA copy, removing the duplicate plus icon and repeated wording.
- Reorganize the Dataset workspace beneath the page title into a responsive 70/30 main-and-sidebar layout, reusing existing section components and styling; move collection creation into a name/description modal and keep collection cards and Project Access in the sidebar.
- Fix Dataset Integrity status so exact duplicate split-leakage findings are reported as issues even when no other file or duplicate findings exist.

### Changed
- Constrain shared page content to a centered 1280px maximum width on wide displays while preserving responsive gutters on smaller screens.

### Added
- Add project-scoped Dataset readiness validation for missing labels, invalid vector/polygon geometry and invalid class references, with per-project findings.
- Detect exact SHA-256 duplicate images assigned across different train/validation/test splits and surface split-leakage findings in the dataset integrity report.

### Documentation
- Added a documentation index with the end-to-end maskforge workflow and the image/dataset/project/annotation relationship diagram.
- Added page-level READMEs for Overview, Projects, Images, Datasets, Annotation Studio and Experiments.
- Added current-versus-target workflow diagrams and explicit implemented/partial/planned status notes, including Dataset page ownership boundaries and quality-control gaps.


### Fixed
- Restore the Dataset Project Access section styling with readable linked-project rows, clear connection status, a dedicated project-link control, and responsive mobile layouts.

### Improved
- Replace the narrow Dataset sidebar with a full-width responsive collection browser, using clear collection cards and compact image/project counts across desktop, tablet and mobile. Keep project access and dataset controls aligned with the shared dark/orange design system.
- Use one accessible custom dropdown component across dataset controls, image-library filters/statuses, and project task selection.

### Changed
- Align the Dataset workspace visual language with maskforge's existing slate surfaces, warm orange accent, DM Sans / Space Grotesk / DM Mono typography, compact borders, and established page-heading patterns.

### Changed
- Redesign the Dataset workspace as a polished dark/emerald Dataset Studio with a clearer collection sidebar, compact workspace summary, split allocation visualisation, project access controls, refined image rows, and responsive layouts.

### Changed
- Separate the global Image Library from Dataset Preparation: the library is the single asset repository, while datasets are reusable collections with independent train/validation/test split membership and project links.
- Allow a dataset to be linked to multiple projects without copying its image blobs; deleting a project now removes its project link and annotation namespace without deleting shared datasets or source images.

### Added
- Migrate existing IndexedDB records to reusable dataset memberships and project-specific annotation records, preserving legacy project/dataset ownership as migration metadata.
- Add dataset-scoped health checks for missing/unreadable originals, size/dimension mismatches, broken previews, storage errors, and byte-identical SHA-256 duplicates; scans run sequentially with progress and cancellation.
- Add dataset preparation controls for creating collections, linking projects, selecting global library assets, and assigning per-dataset splits.
- Correct dashboard project image totals to derive from dataset links, so images in reusable shared datasets are counted for every linked project rather than only their original import owner.
- Add safe dataset lifecycle actions: unlink a project without deleting shared assets, or remove an image from one dataset while retaining its global original and any other dataset memberships.
- Fix image moves between datasets to update membership arrays, split metadata, and dataset counts consistently; no-op moves no longer reset split assignments.


### Changed
- Add responsive layouts for project management, image library, dialogs, and phone navigation across desktop, tablet, mobile, and narrow-mobile breakpoints; prevent long project and image metadata from causing horizontal overflow.

### Added
- Expand project insights with a per-dataset breakdown of image count, annotated-image count, annotation object count, and coverage percentage, alongside project-wide totals and class distribution.

### Changed
- Make the image-library bulk action bar contextual: keep it hidden with no selected thumbnails, reveal it with a subtle height/fade transition on selection, and remove it when the selection is cleared without an abrupt pop-in.

### Changed
- Group every project action icon, including edit, overview, duplicate, import/export, archive/restore, and delete, inside the secondary-actions area.
- Make project action hover/focus states colour-only, without background, border, movement, or layout changes.

### Fixed
- Replace the native project-deletion confirmation and project-overview popover with branded, accessible in-app modal dialogs.

### Added
- Add project duplication, complete portable project backup/restore, and project overview statistics for annotation coverage and class distribution.
- Add a dedicated local-first Projects workspace with project search, active/archived views, create/edit flows, task-type configuration, dataset/image summaries, archive/restore, and confirmed cascading deletion of project-owned local data.

### Changed
- Extend project metadata with optional computer-vision task type and archive timestamp fields while remaining compatible with existing IndexedDB project records.


### Fixed
- Isolate GitHub Pages publishing by environment: production updates the root while preserving `/dev`, and development/feature previews update only `/dev`; both environments include a direct `/annotate` entry point.

### Fixed
- Separate the object-instance heading and the scrollable instance-button list into sibling containers; only the button container scrolls, keeping the heading fixed and preventing it from being pushed away as instances accumulate.

### Fixed
- Highlight the corresponding object-instance rows for every selected vector and show editable vertex nodes/resize handles for all selected vectors; nodes on any selected vector can be dragged directly.
- Fix Ctrl/Cmd-click vector multi-selection across browsers by accepting macOS secondary-button Ctrl-click events and preventing the browser context menu from intercepting modifier-clicks.

### Added
- Add Ctrl/Cmd-click multi-selection for vector annotations, including group dragging, marquee multi-selection, multi-vector copy/paste across images, and group deletion. Cross-image paste preserves relative spacing while scaling the group to the destination image, remaps classes by stable ID/name, assigns fresh vector and instance IDs, and remains one undoable edit.

### Added
- Add a tab-persistent vector clipboard for Ctrl/⌘+C and Ctrl/⌘+V, so copied vectors remain available after switching images or reopening the annotation studio in the same tab. Paste maps geometry proportionally to the target image dimensions, keeps it inside the image bounds, preserves the matching class, creates a fresh object instance, and records one undoable edit.

### Added
- Added a direct `/annotate` entry point that opens the shared vector annotation studio without project setup. Quick annotations use a separate local workspace with direct image upload, browser persistence, and the existing export tools.

### Fixed
- Close every open annotation-format dropdown before opening the Preview Annotations dialog, preventing export/import menus from remaining expanded behind the modal.

### Fixed
- Connected duplicate-name class renaming to an explicit Yes/No merge confirmation. Confirming reassigns vector annotations, object instances, polygon records, and supported legacy mask labels to the existing class across every image in the project, then atomically persists the merged class palette and annotation records; cancelling leaves the original class unchanged.

### Fixed
- Improved COCO interoperability: export standard license/image metadata and sequential category references, retain maskforge IDs and native geometry as optional extensions, and import category mappings, polygon parts, bbox-only/RLE-fallback annotations, and object instances consistently across single-image and dataset workflows.


### Changed
- Render the hollow-circle Point toolbar SVG at 5px; explicitly override the dock's shared 14px SVG sizing so it is visibly smaller than Circle and Ellipse.

### Changed
- Reduce the point annotation's on-canvas diameter from 8px to 4px, with a proportionally smaller selection ring; use a small hollow-circle icon for the Point tool.

### Changed
- Reduce the point annotation's on-canvas diameter from 12px to 8px, with a proportionally smaller selection ring.

### Fixed
- Clear the active vector selection, edit handles, and selection mesh whenever the user switches from Select to another annotation tool, including keyboard shortcuts.

### Fixed
- Center the annotation studio filename on the header's horizontal midpoint at desktop and narrow responsive widths.

### Fixed
- Set the annotation class sidebar minimum width to 250px and removed flex growth from the class list so class rows no longer spread to fill unused panel space.

### Fixed
- Reserve a fixed width for the Show/Hide vectors toggle so changing its label cannot resize or reflow the annotation toolbar.
- Stabilized annotation-studio layout: interaction states are visual-only, editor flex regions can shrink safely, and menus/dialogs stay out of document flow so hover, focus, click, and menu opening do not cause unexpected panel growth.

### Changed
- Standardized the product name, UI copy, technical identifiers, documentation, and GitHub Pages references on lowercase `maskforge`.

### Changed
- Added class renaming and deletion controls. Deleting a class now requires confirmation and permanently removes its annotations and instances across the project without reassigning them; the final remaining class cannot be deleted.

### Changed
- Made annotation classes project-wide so every image in a project shares the same class names, IDs, values, and colors. Added per-class color editing and persisted the shared class palette with the project. Renamed the class section label to **CLASSES**, changed class swatches to unoutlined circles, reduced vector edit nodes, and removed the duplicate help icon from the shortcuts control.

### Changed
- Reworked the per-image annotation preview into a format-aware inspector with a visual vector overlay, native maskforge JSON view, and structured CSV-style table. Added compact responsive tabs, readable code styling, sticky table headers, and horizontally scrollable narrow-screen table layout.

### Added
- Added `Ctrl/⌘ + ←` and `Ctrl/⌘ + →` shortcuts to browse previous/next images in the active dataset; navigation saves the current annotation first and respects dataset boundaries. Added both shortcuts to the bottom strip and shortcut guide.

### Added
- Made point annotations render as consistent 12px screen-space dots with a contrasting outline and selection ring, while retaining a 4px image-space radius for saved/exported geometry.

### Added
- Added a compact annotation keyboard-shortcut guide modal, available from the bottom shortcut strip or with `?`; simplified the bottom strip to the primary drawing and selection tools.

### Fixed
- Fixed Pan tool dragging by capturing pointer movement deltas before scheduling the offset state update, preventing the drag reference mutation from zeroing the delta.

### Changed
- Changed annotation studio fullscreen to an in-page fixed overlay so `Esc` remains available to cancel/release the active annotation draft; use the fullscreen button or `F` to exit fullscreen.
- Renamed the dataset archive import menu to **Import dataset (.zip)** and made annotation-format dropdowns mutually exclusive.

### Added
- Added a fullscreen control beside the annotation canvas zoom controls. The entire annotation studio enters browser fullscreen, with the `F` shortcut to toggle and `Esc` to exit.

### Changed
- Aligned the single-image Import annotations menu with every format offered by Export annotations: CSV, maskforge JSON, YOLO detection, COCO, YOLO segmentation, Pascal VOC XML, LabelMe JSON, CVAT XML, and Supervisely JSON. Added format-aware parsing and optional YOLO classes.txt import.

### Added
- Format-specific dataset ZIP export/import for maskforge native JSON, CSV, YOLO detection, YOLO segmentation, COCO instances, Pascal VOC, LabelMe, CVAT for images, and Supervisely projects. Archives include original images and each format's expected labels, metadata, configuration, and directory structure.
- Explicit format selection, schema-aware archive parsers, image filename/dimension matching, replacement confirmation, and vector persistence for imported annotations.
- ZIP central-directory parsing for stored/deflated archives, safe path handling, deterministic YOLO splits, and duplicate-filename safeguards.
- SHA-256 source-image fingerprints in maskforge metadata sidecars; imports verify image identity before replacing annotations.

### Changed
- Expanded annotation export interoperability with YOLO instance-segmentation labels, Pascal VOC XML, LabelMe JSON, CVAT for images XML, and Supervisely JSON alongside CSV, maskforge JSON, YOLO detection, and COCO.
- Documented format-specific geometry conversion: box-only formats use enclosing boxes; polygon-based formats sample circles/ellipses; maskforge metadata extensions retain exact native geometry where supported by the receiving format.
- Removed the fixed maximum width from the main content wrapper so the workspace uses the available screen width, retaining responsive side padding.
- Styled image navigation as ‹ Prev and Next ›, with directional icons outside their labels.
- Removed the inset left accent stripe from the active object-instance row while retaining its selected background and text styling.
- Highlighted the active object instance in the object-instance list whenever its vector annotation is selected.
- Added previous/next image controls beside Back to dataset in the annotation studio header; navigation stays within the currently selected project dataset.
- Removed the polygon/polyline action strip from the floating tool dock; finish drafts with Enter and cancel with Escape.

### Architecture migration
- Added annotation interchange actions for CSV, maskforge JSON, YOLO detection labels, and COCO instance annotations, plus CSV/JSON/COCO import and an original-image vector-overlay preview.
- Introduced the canonical vector annotation geometry contract for points/circles, ellipses, rectangles, polylines, and polygons, including validation, bounds, translation, and native path tracing.
- Added the native SVG vector editor as the active canvas: point, polyline, polygon, rectangle, circle, and ellipse geometry are created and rendered directly over the read-only source image.
- Replaced pixel-based selection, movement, vertex editing, deletion, clear-all, and undo/redo with vector-object operations and snapshots.
- Newly saved annotation records contain vector geometry and metadata only; the legacy raster fields are optional and omitted on save.
- Added automatic legacy raster conversion to exact-coverage, vertically merged vector rectangles, preserving previously saved polygon geometry where available.
- Added resize handles for rectangle, circle, and ellipse vector objects.
- Preserved touch-pointer editing and two-finger pinch zoom in the vector viewport.
- Added portable vector-annotation JSON export.
- Added explicit semantic and instance PNG export by rasterizing vector objects on demand, plus a JSON sidecar mapping class and instance values to stable IDs and names. Export processing is bounded to each object's geometry bounds rather than reading the full image for every object.

### Added
- Replaced brush and eraser with polyline, rectangle, circle, ellipse, and point tools; retained polygon, select, and pan in the compact 50px canvas dock.
- Added drag previews for rectangle, circle, and ellipse, click-to-place polyline vertices, and single-click point marks without editable vertex nodes. Reduced geometric vertex handles and circle/ellipse tessellation to 10 vertices. Point marks are compact circular dots, and the object-instance list scrolls independently.
- Added a canvas-first annotation layout with a compact icon-only tool dock, hover tooltips, in-canvas zoom controls, and a consolidated history/mask command bar with context-aware disabled states.
- Added browser-local project, dataset, image, and annotation persistence using IndexedDB.
- Added multi-image import, MIME/size validation, image dimension extraction, and WebP thumbnail generation.
- Added separate storage for image previews and original blobs so gallery reads do not load full-resolution originals.
- Added an annotation viewport with on-demand original-image decoding, fit-to-view rendering, zoom, pan, and source-pixel coordinate mapping.
- Added geometric annotation tools with semantic class coloring, editable polygon-backed geometry, and an integer label raster.
- Added polygon annotation geometry, closed polygon previews, vertex editing, mask selection, movement, deletion, and keyboard nudging.
- Added undo/redo coverage for supported mask and polygon edits.
- Added a separate `Uint32` instance-ID raster and stable instance metadata for polygon-created objects.
- Added persistence and editing support for polygon instance identity across selection, movement, deletion, vertex edits, save/reopen, and supported undo/redo flows.
- Added descriptive GitHub Actions workflow and job names for code validation and development preview deployment.

### Compatibility and limitations
- Raster-only legacy annotations are vectorized as rectangles that preserve pixel coverage; the original hand-drawn contour and primitive intent cannot be reconstructed.
- Mobile touch dragging for polygon nodes and selected objects still needs dedicated device QA.
- Dataset-wide archive export, model-assisted suggestions, and semi-supervised experiments remain planned. Per-image annotation exports are implemented for the documented formats.
- Match point-dot and edit-node outlines to a darker shade of each annotation class color; remove the duplicate Classes heading from the class panel.
- Show a subtle clipped mesh fill only while a vector annotation is selected, preserving its class-colored outline.


- Tightened annotation-studio header sizing and class-sidebar bounds: filenames truncate safely, toolbar groups cannot force horizontal overflow, and long class/instance lists scroll inside a bounded panel instead of stretching the editor.

- Fixed project archive restore so per-dataset train/validation/test assignments are remapped to the restored dataset IDs instead of being lost when a project is duplicated or imported.

- Added project-scoped annotation coverage and vector class-distribution analytics to the Dataset workspace. Shared datasets now report saved annotation coverage independently for each linked project; raster-only masks count toward coverage but not vector-object class totals. Updated the Dataset page README and workflow diagram.
