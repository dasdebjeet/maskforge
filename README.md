<p align="center">
  <img src="docs/assets/maskforge-brand-lockup.svg" alt="maskforge" width="200" />
</p>
<p align="center"><strong>From Pixels to Intelligence.</strong></p>

---

maskforge is a browser-first image annotation studio for semantic and instance segmentation. It includes a browser-based Annotation Studio at `/annotate` and five AI Assist model integrations for interactive and class-aware segmentation. Dataset AI Studio now provides a split-aware preparation workspace; batch inference, prediction review, and training workflows remain under development.

> The goal is not to hide annotation behind automation. The goal is to make high-quality annotation faster, more inspectable, and easier to experiment with.

## Product direction

maskforge is designed as a precision-focused digital atelier rather than a generic SaaS dashboard.

- **Foundry visual identity:** obsidian and graphite surfaces, warm bone typography, signal-orange actions, and cobalt model cues.
- **Vector-first workflow:** annotations are editable vector objects in source-image coordinates; raster masks are generated only for explicit export.
- **Human-in-the-loop:** generated suggestions will remain candidates until a person reviews and accepts or edits them.
- **Browser-first:** local project persistence and browser-side annotation are the initial architectural direction.

## Current implementation

> **Vector-first editor:** the active annotation canvas now creates, renders, selects, moves, edits, deletes, saves, and histories vector objects. Raster masks are generated only when the user explicitly exports semantic/instance PNGs. Existing raster-only records are converted to vector rectangles during load; their pixel coverage is retained, but original hand-drawn boundaries that were never stored as geometry cannot be reconstructed.

The development branch currently includes:

- Persistent projects, datasets, image metadata, thumbnails, originals, and annotations using IndexedDB.
- Multi-image local import with format validation and a 25 MB per-image limit.
- Browser-side image decoding, dimension extraction, and WebP thumbnail generation (320 px maximum longest edge).
- Separate IndexedDB stores for lightweight image previews and original image blobs; gallery views load thumbnails, while the annotation workspace fetches the active original on demand.
- Annotation viewport with fit-to-view, zoom, pan, and source-pixel coordinate mapping.
- Canvas-first editing layout with a vertically centered, icon-only 50px tool dock, hover tooltips, in-canvas zoom controls, and a consolidated history/mask command bar.
- Vector annotation editor with native SVG rendering for point, polyline, polygon, rectangle, circle, and ellipse geometries in source-image coordinates.
- Object-level hit testing, topmost selection, object movement, polygon/polyline vertex editing, marquee selection, deletion, clear-all, and snapshot-based undo/redo.
- Vector-only persistence in IndexedDB: class metadata, instance metadata, and vector geometry. No semantic or instance pixel arrays are stored for newly saved annotations.
- Explicit semantic/instance PNG export rasterizes vectors on demand at original image dimensions and writes a JSON class/instance mapping sidecar; export is not part of the editable state.
- Legacy migration converts pixel-only label regions into vertically merged vector rectangles, while previously saved polygon vertices are retained where available.
- GitHub Actions workflows for TypeScript validation, production builds, and development preview deployment.

### Vector and export model

Semantic class identity and object identity remain separate metadata attached to each vector object. maskforge JSON is the lossless native interchange format. Per-image exports also include CSV, COCO, YOLO detection and segmentation, Pascal VOC XML, LabelMe JSON, CVAT for images XML, and Supervisely JSON. Explicit mask export produces a grayscale semantic PNG, an RGB-encoded instance PNG, and a JSON sidecar mapping class values and encoded instance values back to stable IDs and names. Formats with limited geometry support use documented conversions; no raster mask is stored during normal editing or saving.

### Known limitations

- Touch pointer interaction and two-finger pinch zoom are implemented; manual QA on physical mobile devices is still required.
- Older raster-only annotations are converted to exact-coverage vector rectangles. This preserves labelled pixels but cannot recover the original human-drawn boundary or primitive type when that geometry was never saved.
- Per-image annotation export is available in CSV, maskforge JSON, COCO, YOLO detection, YOLO segmentation, Pascal VOC XML, LabelMe JSON, CVAT for images XML, and Supervisely JSON. Dataset-wide format-specific ZIP archives include source images, labels, metadata, configuration and each format's expected directory structure. Matching archive import validates image identity and restores editable vectors for images already present in the selected dataset.
- Data is stored in the current browser profile. Export important work before clearing site data or browser storage.

## Tech stack

- React + TypeScript
- Vite
- Native IndexedDB
- SVG vector rendering and Canvas image decoding/export
- WebP thumbnails
- Lucide icons
- Worker-isolated ONNX Runtime Web inference for SAM 2.1 Tiny, SAM 3, YOLO11n-seg, YOLO26n-seg and YOLOE-26n-seg

## Run locally

Requirements: Node.js 24 or a compatible current LTS release, and npm.

```bash
git clone https://github.com/dasdebjeet/maskforge.git
cd maskforge
git switch development
copy .env.example .env
npm install
npm run models:setup
npm run dev
```

Open the local URL printed by Vite.

### Environment and model defaults

- Copy `.env.example` to `.env` for local overrides. `VITE_*` values are public build-time configuration and must never contain secrets.
- `src/config/appConfig.ts` provides typed application defaults.
- `public/models/manifest.json` is the source of truth for model versions, release tags, delivery strategies, asset names and recorded licenses.
- `npm run models:setup` downloads or repairs the local model assets in `public/models/`. It reuses valid files and checks published sizes/digests where available.
- `npm run models:setup -- --check` checks the local asset set without downloading; `npm run models:setup -- --force` forces a fresh download.
- `npm run models:manager` starts the optional local companion service at `http://127.0.0.1:4179`. It reports setup status and starts the downloader; it is not used for inference.
- Local inference loads files from the local project. GitHub Pages fetches assets from the configured Pages/GitHub raw sources and persists eligible assets in browser Cache Storage.
- Keep the entire `public/models/` directory, including the manifest and shared `onnxruntime/` assets. Do not place training checkpoints or datasets in this browser-delivery directory.

See the [standalone /annotate guide](docs/annotate/README.md), [five-model comparison](docs/models/README.md), [shared model/training architecture](docs/models/common/README.md), and [online/offline setup guide](docs/offline-model-manager.md).

Validate the project:

```bash
npm run typecheck
npm run build
npm run preview
```

## Repository workflow

- `main` is the stable branch.
- `development` is the integration branch.
- Create focused feature branches from the latest `development` commit; never commit directly to `main` or `development`.
- Before opening a PR, run `npm run typecheck`, `npm run build`, and `npm run test:e2e`, plus any targeted tests relevant to the change.
- Open feature PRs into `development`. Wait for TypeScript/build and Chromium browser checks to pass before merging.
- After merging, wait for the development preview deployment and verify the changed workflow in a real browser.
- Promote `development` to `main` only through a release PR after preview verification and successful release checks.
- After merging a release, wait for production deployment and smoke-test the live site.
- Documentation-only changes may skip CI; application code and workflow/configuration changes must use relevant validation workflows.

See the [development and release workflow](docs/development-workflow.md) for the full policy and PR checklist. GitHub Actions runs must be reported accurately: pending is not passed, and automated checks do not replace manual preview verification.

## Documentation

- [Standalone Annotation Studio `/annotate` guide](docs/annotate/README.md)
- [AI Assist model comparison and individual model guides](docs/models/README.md)
- [Shared model architecture and future training handoff](docs/models/common/README.md)
- [Online/offline model setup](docs/offline-model-manager.md)
- [Documentation index and end-to-end workflow](docs/README.md)
- [Architecture](docs/architecture.md)
- [Development plan](docs/development-plan.md)
- [Roadmap](docs/roadmap.md)
- [Changelog](CHANGELOG.md)

Each implemented or planned workspace page has its own README under `docs/pages/`. These documents describe page purpose, inputs, outputs, workflow diagrams, data ownership, current capabilities and planned work.

## License

A license has not been selected yet. Until one is added, all rights are reserved by the copyright holder.
