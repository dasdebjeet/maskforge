# Online and offline AI model assets

MaskForge has two asset-delivery paths. Local development can populate the repository's `public/models/` folder. GitHub Pages downloads assets from the hosted release paths and stores eligible files in the current browser's persistent Cache Storage. These paths are related but are not the same storage location.

## Local development: download assets

Requirements: Node.js and npm dependencies installed.

From the repository root, you can download assets directly:

```powershell
npm install
npm run models:setup
```

Useful variants:

```powershell
npm run models:setup -- --check
npm run models:setup -- --force
```

- `--check` reports local model asset status without downloading.
- `--force` downloads the configured assets again rather than reusing valid local files.
- The setup script reads `public/models/manifest.json`, resolves release assets, reuses valid files, checks published byte sizes/digests where available, and prepares the SAM 2.1 WASM encoder chunks.
- Keep `public/models/manifest.json`, all five model directories and the shared `public/models/onnxruntime/` directory. Do not remove the whole folder as a cleanup step.

## Optional Local Model Manager

The companion service is a convenience layer for the local Model Setup modal. It is not an inference server and is not required to run a model once its assets are available.

Start it from the repository root:

```powershell
npm run models:manager
```

It listens on `http://127.0.0.1:4179`. Keep the terminal running while using the local `/annotate` route if you want the modal to inspect asset status or start a download.

The service exposes local status, health and download-progress endpoints to the local MaskForge development origins. It starts `scripts/setup-models.mjs` for the actual file download. Closing the modal does not cancel an active download.

**You do not need Model Manager for inference or offline use.** You can run `npm run models:setup` directly, and once assets exist the browser workers load them from the local project.

## GitHub Pages: online asset delivery

A hosted GitHub Pages deployment cannot write into the user's local repository. It obtains model files through the delivery strategy in `public/models/manifest.json`:

- Most model files are served from the configured same-origin Pages `models/` paths.
- SAM 3 uses a chunk manifest and its published `sam3-assets` branch.
- The shared model asset loader uses the browser Cache API for assets marked `persistent`, with a model-version cache key.

The first use of a model requires internet access. After an asset has been fetched and persisted, later visits in the same browser profile can reuse the cached response. Model Manager is not involved in this hosted path.

## Offline behavior

### Local checkout

1. Download all required assets while online using Model Manager or `npm run models:setup`.
2. Check readiness with `npm run models:setup -- --check`.
3. Start the Vite app and initialize the models you intend to use.
4. Disconnect from the internet and verify inference.
5. Leave `public/models/` intact.

### GitHub Pages

1. Visit the hosted development deployment while online.
2. Initialize each model you intend to use so its assets are fetched and cached.
3. Confirm that the browser reports successful model initialization.
4. Disconnect and reload the hosted page to test cached asset reuse.

Offline Pages availability depends on the browser retaining the site's app files and Cache Storage entries. It is scoped to that browser profile/device; private browsing, clearing site data, browser cache eviction or switching profiles can remove availability. A model that has never been fetched in that browser cannot be expected to work offline.

## Model inventory

The manifest currently defines:

- SAM 2.1 Tiny
- SAM 3
- YOLO11n-seg
- YOLO26n-seg
- YOLOE-26n-seg
- ONNX Runtime Web support files

See [the five-model comparison](./models/README.md) for model roles, prompts, runtime paths and license notes.

## Scope and security

The companion service binds only to loopback `127.0.0.1` and accepts requests from configured local MaskForge origins. It is not exposed as a public API. A GitHub Pages tab cannot use it to write into a local checkout, and it should never be deployed as a public download service.
