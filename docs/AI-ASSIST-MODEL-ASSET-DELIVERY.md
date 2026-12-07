# Unified model asset delivery

## Goals

MaskForge uses one model registry and one browser asset manager for every ONNX model. Delivery origin may differ by model size, but download, validation, cache, assembly, progress, and diagnostics must have one contract.

## Delivery strategies

- `pages`: same-origin assets published under `public/models/<model-id>/`. Preferred for small and medium models.
- `github-raw-branch`: assets split into sub-100 MB parts and published to a dedicated repository branch. Reserved for payloads that cannot fit the GitHub Pages site budget.

Do not move all models to one storage tier merely for consistency. Keep the delivery strategy in manifest metadata.

## Manifest contract (schemaVersion 2)

Each model keeps its existing `release` and `assets` metadata and adds:

- `delivery.strategy`: `pages` or `github-raw-branch`
- `delivery.basePath`: relative Pages directory for `pages`
- `delivery.repository`, `branch`, `manifestUrl`: required for `github-raw-branch`
- `delivery.cache`: `persistent` or `http`
- `delivery.chunkSizeBytes`: target maximum chunk size (90 MiB by default)
- `delivery.fetchConcurrency`: bounded parallel part downloads (3 by default)

The legacy model-specific asset fields remain during migration so existing workers continue to function. Do not remove them until every consumer uses the shared asset manager.

## Runtime requirements

1. Resolve and validate the manifest before fetching model data.
2. Fetch independent chunks with bounded concurrency; do not launch an unbounded request fan-out.
3. Cache chunks independently. A missing or invalid chunk must not invalidate already cached chunks.
4. Validate HTTP status, expected part length, and complete assembled byte length where metadata is available.
5. Avoid holding duplicate full-model buffers. Prefer streaming/cache-backed assembly where supported; measure peak memory before selecting an implementation.
6. Keep ONNX session lifecycle separate from asset caching. Reuse a live worker/session across image changes where the feature lifecycle permits.
7. Report download, cache hit, assembly, session creation, and inference timings independently.
8. Fall back gracefully when Cache API quota is unavailable; never make persistent caching a correctness requirement.

## Migration sequence

1. Add schema and typed delivery metadata without changing existing download paths.
2. Optimize SAM 3 chunk retrieval with bounded parallel downloads (three workers), independent persistent chunk caching, ordered assembly, and separate download/assembly/session timing. Skip asset publication when the generated chunk manifest is unchanged.
3. Move YOLO to the shared asset manager.
4. Move SAM 2.1 to the shared asset manager (implemented; browser validation pending).
5. Standardize worker/session reuse and diagnostics.
6. Benchmark cold and warm loads on representative devices before changing defaults.

## Shared browser asset manager

The reusable implementation lives in `src/features/models/modelAssetManager.ts`.

- Resolves model assets from the application manifest.
- Supports same-origin Pages assets and raw-branch chunk manifests.
- Uses a versioned Cache API key so a model version change does not reuse stale bytes.
- Downloads chunked assets with bounded concurrency and restores manifest order.
- Checks assembled byte length when the chunk manifest provides it.
- Reports cache hits, downloads, cache-write fallbacks, progress, and asset assembly.
- Continues without persistent caching when Cache API access or quota is unavailable.

SAM 2.1 resolves its WebGPU assets, WASM decoder, and both WASM encoder parts through the shared manager. WASM parts are cached independently and assembled in manifest order. ONNX session creation, preprocessing, prompt handling, and mask generation remain in the SAM 2.1 worker. Browser validation confirmed WebGPU initialization, image encoding, repeated prompt inference, and mask acceptance. Cache-hit/download, asset-ready, and session-ready diagnostics are promoted to the normal console info level so warm-cache behavior can be verified without enabling verbose debug output.

YOLO now loads both its ONNX checkpoint and the YOLOE static prompt profile through this manager. Its worker still owns ONNX Runtime session creation, preprocessing, output-contract detection, NMS, and mask generation; those inference paths are intentionally unchanged.

SAM 3 currently retains its proven worker-local chunk loader. The shared manager supports the same Pages/raw-branch delivery shapes, but SAM 3 will only be migrated after the common implementation has been validated with the smaller YOLO assets.

## Non-goals

- Do not reduce precision or change model checkpoints as a loading-time workaround.
- Do not add third-party proxy infrastructure.
- Do not put large model payloads into application source branches.
- Do not merge to `main` until the development build and browser tests pass.
