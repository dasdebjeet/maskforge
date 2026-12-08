<p align="center">
  <img src="../../public/favicon.svg" alt="maskforge logo" width="64" height="64" />
</p>
<h1 align="center">maskforge</h1>
<p align="center"><strong>From Pixels to Intelligence.</strong></p>

---

# Standalone Annotation Studio — `/annotate`

This is the primary user guide for the standalone annotation route. It covers opening the editor, preparing models, annotating an image, saving work, and running AI Assist online or offline.

## What `/annotate` is

`/annotate` opens the same browser-based annotation engine used by project workflows, but in a quick, project-free context. It is designed for focused image annotation without first creating a project and dataset.

- **Browser-first:** image files and annotation state are handled in the browser.
- **Local persistence:** quick-annotation records are stored in the current browser profile using IndexedDB.
- **Vector-first editing:** ordinary annotation tools create editable geometry; they do not paint destructive changes into the source image.
- **Model-assisted, human-controlled:** AI outputs are suggestions. Review and edit them before treating them as final labels.
- **No mandatory backend for inference:** model execution uses ONNX Runtime Web in browser workers.

## Open the page

### Local development

From the repository root:

```powershell
npm install
npm run dev
```

Open the Vite URL printed in the terminal and navigate to `/annotate` (normally `http://localhost:5173/annotate`).

### Hosted development preview

Open the repository's GitHub Pages development deployment and append `/annotate` to its base path. The hosted page loads model assets from the deployment's configured asset paths and caches eligible assets in browser Cache Storage.

## First-time workflow

```mermaid
flowchart TD
  A[Open /annotate] --> B[Choose or add an image]
  B --> C[Image opens in annotation canvas]
  C --> D[Create or select a class]
  D --> E[Choose a vector tool or AI Assist]
  E --> F{AI Assist?}
  F -- No --> G[Draw and edit vector geometry]
  F -- Yes --> H[Choose a model and provide prompts]
  H --> I[Inspect generated mask candidate]
  I --> J[Accept, refine or discard candidate]
  G --> K[Save annotation]
  J --> K
  K --> L[Export when needed]
```

1. Open `/annotate`.
2. Add an image using the image-import control. The original file is retained as the source image.
3. Create or select a class. Use clear, consistent class names for the objects or regions you label.
4. Use the annotation tools to create geometry, or open **AI Assist** to request a model suggestion.
5. Inspect every suggestion. Refine or reject inaccurate masks; model output is not ground truth by itself.
6. Save your work. Export annotations when you need to move them to another tool or training pipeline.

## Annotation tools

| Tool | Use |
|---|---|
| Select / move | Select objects, move them, and edit supported geometry |
| Point | Place a compact point annotation |
| Polyline | Mark open paths or linear structures |
| Polygon | Trace closed object or region boundaries |
| Rectangle | Mark axis-aligned rectangular regions |
| Circle / ellipse | Mark round or elliptical regions |

The editor stores geometry in source-image coordinates. Zooming and panning change the viewport, not the underlying annotation coordinates. Use undo/redo for supported edits. The original image remains separate from annotation overlays.

## AI Assist workflow

AI Assist is an interactive model-assisted workflow inside the annotation canvas.

1. Open **AI Assist**.
2. Select one of the available models.
3. Wait for model initialization and image encoding to complete.
4. Use the prompt controls supported by that model. SAM 2.1 uses foreground/background points and a bounding box; SAM 3 uses a text concept prompt; YOLO models run class-aware segmentation and YOLOE uses its configured prompt/profile pathway.
5. Inspect the candidate mask, including its boundary and any disconnected regions.
6. Accept it only when it matches the intended object. Continue refining or discard it otherwise.
7. Save the resulting annotation state.

Model-specific prompt behavior and limitations are documented in [the model guide](../models/README.md).

## Online and offline operation

### Online: local development

The first local setup downloads model weights and supporting files into `public/models/`. From the repository root, either use the companion manager:

```powershell
npm run models:manager
```

Keep that terminal running, then open `http://localhost:5173/annotate`. When the modal reports missing assets, choose **Download all**.

You can also run the downloader directly without the companion service:

```powershell
npm run models:setup
```

To validate the local files without downloading:

```powershell
npm run models:setup -- --check
```

To force a fresh download of the configured assets:

```powershell
npm run models:setup -- --force
```

The setup script verifies available published size and digest metadata, reuses valid files, and repairs missing or invalid files. Keep the full `public/models/` directory, including the manifest and shared ONNX Runtime files.

### Online: GitHub Pages

The hosted site cannot write files into your local `public/models/` directory and does not use your local Model Manager. It fetches model files from the configured Pages or GitHub raw asset source. Eligible files are stored in browser Cache Storage under a versioned cache so later loads can reuse them.

A first use of a model requires network access to retrieve its assets. The Model Manager companion service is not required for hosted inference.

### Offline: local development

1. Complete the initial model download while connected to the internet.
2. Confirm all model integrations and ONNX Runtime files are reported ready.
3. Open `/annotate` and initialize the model(s) you intend to use at least once.
4. Disconnect from the internet and reload the local app.
5. Test inference.

Local inference reads files served from the local project. Do not delete or rename `public/models/`.

### Offline: previously visited GitHub Pages deployment

A hosted browser session can reuse model assets only after they have been fetched and persisted in that browser's Cache Storage. Open each model you need while online before relying on offline use. Offline availability is browser/profile/device-specific; clearing site data, using a private window, changing browser profiles, or cache eviction can remove the cached assets. The hosted app shell itself must also be available offline for the route to open.

## Saving, exporting and data safety

- Quick-annotation data is stored in the current browser profile, not automatically synchronized to GitHub or another computer.
- Export important annotation work regularly.
- Clearing site data or browser storage can remove local images and annotations.
- The native MaskForge JSON format is the preferred lossless interchange format. Other supported exports include CSV, COCO, YOLO detection/segmentation, Pascal VOC, LabelMe, CVAT for images and Supervisely.
- Semantic and instance PNG masks are generated as explicit export derivatives; they are not the editable source of truth for vector annotations.

## Troubleshooting

| Symptom | What to check |
|---|---|
| Model Setup says manager unavailable | Start `npm run models:manager` from the repository root, or run `npm run models:setup` directly |
| Model download fails | Check internet access, retry the setup command, and inspect the manager terminal/browser console |
| Model initializes but no useful mask appears | Check prompt placement, model-specific prompt format, image complexity and candidate quality |
| Browser reports WebGPU errors | Try a supported browser/device; check whether the model worker has a WASM fallback (SAM 3 is WebGPU-oriented) |
| Offline model fails to load | Confirm the local assets exist, or that the hosted browser previously cached the model assets; do not clear site data |

## Related documentation

- [Model selection and comparison](../models/README.md)
- [Shared model and training architecture](../models/common/README.md)
- [Local model setup and manager](../offline-model-manager.md)
- [Project-based Annotation Studio](../pages/annotation-studio/README.md)
