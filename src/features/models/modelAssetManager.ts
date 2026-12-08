import { getModelManifest } from "../../config/appConfig";

type AssetCallbacks = {
  onProgress?: (progress: number | null) => void;
  onDiagnostic?: (event: string, details: Record<string, unknown>) => void;
};

type ChunkManifest = {
  schemaVersion?: number;
  release?: string;
  assets?: Record<string, { parts?: string[]; bytes?: number }>;
};

const CACHE_NAME = "maskforge-model-assets-v1";
const DEFAULT_CONCURRENCY = 3;

function report(callbacks: AssetCallbacks, event: string, details: Record<string, unknown> = {}) {
  callbacks.onDiagnostic?.(event, details);
}

function versionedCacheRequest(url: string, version: string): Request {
  const key = new URL(url);
  key.searchParams.set("maskforge-model-version", version);
  return new Request(key.toString(), { method: "GET" });
}

async function openPersistentCache(callbacks: AssetCallbacks): Promise<Cache | null> {
  if (typeof caches === "undefined") {
    report(callbacks, "asset-cache-unavailable");
    return null;
  }
  try {
    return await caches.open(CACHE_NAME);
  } catch (error) {
    report(callbacks, "asset-cache-unavailable", { message: error instanceof Error ? error.message : String(error) });
    return null;
  }
}

async function readResponse(
  response: Response,
  callbacks: AssetCallbacks,
  progressOffset = 0,
  progressScale = 1,
): Promise<ArrayBuffer> {
  const total = Number(response.headers.get("content-length"));
  if (!response.body) {
    const buffer = await response.arrayBuffer();
    callbacks.onProgress?.(Number.isFinite(total) && total > 0 ? Math.min(100, Math.round(progressOffset + progressScale * 100)) : null);
    return buffer;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    chunks.push(value);
    received += value.byteLength;
    if (Number.isFinite(total) && total > 0) {
      callbacks.onProgress?.(Math.min(100, Math.round(progressOffset + progressScale * received / total * 100)));
    }
  }
  const bytes = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes.buffer;
}

async function isValidJsonResponse(response: Response): Promise<boolean> {
  if (!response.ok) return false;
  try {
    JSON.parse(await response.clone().text());
    return true;
  } catch {
    return false;
  }
}

async function getCachedOrFetch(
  url: string,
  version: string,
  cache: Cache | null,
  callbacks: AssetCallbacks,
  label: string,
  expectedBytes?: number,
): Promise<{ response: Response; cached: boolean; persist: Promise<void> }> {
  const key = versionedCacheRequest(url, version);
  const cached = cache ? await cache.match(key).catch(() => undefined) : undefined;
  let invalidCachedJson = false;
  if (cached) {
    const invalidJson = /\.json$/i.test(label) && !(await isValidJsonResponse(cached));
    const invalidSize = expectedBytes !== undefined && (await cached.clone().arrayBuffer()).byteLength !== expectedBytes;
    if (invalidJson || invalidSize) {
      invalidCachedJson = true;
      await cache?.delete(key).catch(() => false);
      report(callbacks, "asset-cache-invalidated", {
        asset: label,
        url,
        reason: invalidJson ? "cached-response-is-not-valid-json" : "cached-asset-size-mismatch",
        expectedBytes,
      });
    } else {
      report(callbacks, "asset-cache-hit", { asset: label, url });
      return { response: cached, cached: true, persist: Promise.resolve() };
    }
  }

  report(callbacks, "asset-download-start", { asset: label, url, bypassHttpCache: invalidCachedJson });
  let response: Response;
  try {
    response = await fetch(url, { mode: "cors", cache: invalidCachedJson ? "no-store" : "force-cache" });
  } catch (error) {
    throw new Error(label + " could not be fetched from " + url + ": " + (error instanceof Error ? error.message : String(error)));
  }
  if (!response.ok) throw new Error(label + " download failed (HTTP " + response.status + ") from " + url + ".");
  if (/\.json$/i.test(label) && !(await isValidJsonResponse(response))) {
    const preview = (await response.clone().text()).slice(0, 100).replace(/\s+/g, " ");
    throw new Error(label + " returned invalid JSON from " + url + " (content-type: "
      + (response.headers.get("content-type") || "unknown") + "; body starts: " + JSON.stringify(preview) + ").");
  }
  const persist = cache
    ? cache.put(key, response.clone()).then(() => undefined).catch(error => {
      report(callbacks, "asset-cache-write-skipped", { asset: label, message: error instanceof Error ? error.message : String(error) });
    })
    : Promise.resolve();
  return { response, cached: false, persist };
}

async function loadPagesAsset(
  modelId: string,
  assetName: string,
  model: Awaited<ReturnType<typeof getModelManifest>>["models"][string],
  callbacks: AssetCallbacks,
): Promise<ArrayBuffer> {
  const basePath = model.delivery?.basePath ?? `models/${modelId}`;
  const appBase = import.meta.env.BASE_URL.replace(/dev\/$/, "");
  const url = new URL(`${basePath.replace(/^\/+|\/+$/g, "")}/${assetName}`, new URL(appBase, globalThis.location.origin)).toString();
  const cache = model.delivery?.cache === "persistent" ? await openPersistentCache(callbacks) : null;
  const expected = model.assetMetadata?.[assetName];
  const { response, cached, persist } = await getCachedOrFetch(url, model.version, cache, callbacks, assetName, expected?.size);
  if (cached) callbacks.onProgress?.(100);
  let buffer: ArrayBuffer;
  try {
    buffer = await readResponse(response, callbacks);
  } catch (error) {
    if (cached) await cache?.delete(versionedCacheRequest(url, model.version)).catch(() => false);
    throw new Error(assetName + " response body could not be read from " + url + ": " + (error instanceof Error ? error.message : String(error)));
  }
  await persist;
  if (!buffer.byteLength) throw new Error(assetName + " is empty.");
  if (expected?.size !== undefined && buffer.byteLength !== expected.size) {
    await cache?.delete(versionedCacheRequest(url, model.version)).catch(() => false);
    throw new Error(assetName + " has an invalid size from " + url + ": expected " + expected.size + " bytes, received " + buffer.byteLength + ". Re-run model setup to repair the local asset.");
  }
  if (expected?.sha256 && typeof crypto !== "undefined" && crypto.subtle) {
    const digest = await crypto.subtle.digest("SHA-256", buffer);
    const actual = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, "0")).join("");
    if (actual !== expected.sha256.toLowerCase()) {
      await cache?.delete(versionedCacheRequest(url, model.version)).catch(() => false);
      throw new Error(assetName + " failed SHA-256 verification from " + url + ".");
    }
  }
  report(callbacks, "asset-ready", { asset: assetName, bytes: buffer.byteLength, source: "pages", cached });
  return buffer;
}

async function loadChunkedAsset(
  modelId: string,
  assetName: string,
  model: Awaited<ReturnType<typeof getModelManifest>>["models"][string],
  callbacks: AssetCallbacks,
): Promise<ArrayBuffer> {
  const remoteManifestUrl = model.delivery?.manifestUrl;
  if (!remoteManifestUrl) throw new Error("The " + modelId + " delivery manifest URL is missing.");
  const basePath = model.delivery?.basePath ?? `models/${modelId}`;
  const appBase = import.meta.env.BASE_URL;
  const localManifestUrl = new URL(`${basePath}/manifest.json`, new URL(appBase, globalThis.location.origin)).toString();
  let manifestUrl = remoteManifestUrl;
  let manifestResponse: Response;
  if (globalThis.location.hostname === "localhost" || globalThis.location.hostname === "127.0.0.1") {
    manifestResponse = await fetch(localManifestUrl, { cache: "no-cache" });
    if (manifestResponse.ok) manifestUrl = localManifestUrl;
    else manifestResponse = await fetch(remoteManifestUrl, { mode: "cors", cache: "no-cache" });
  } else {
    manifestResponse = await fetch(remoteManifestUrl, { mode: "cors", cache: "no-cache" });
  }
  if (!manifestResponse.ok) throw new Error("The " + modelId + " chunk manifest could not be fetched (HTTP " + manifestResponse.status + ").");
  const chunkManifest = await manifestResponse.json() as ChunkManifest;
  if (chunkManifest.release !== model.release.tag) {
    throw new Error("The " + modelId + " chunk manifest release does not match the application model manifest.");
  }
  const asset = chunkManifest.assets?.[assetName];
  if (!asset || !Array.isArray(asset.parts) || asset.parts.length === 0) {
    throw new Error("The chunk manifest does not contain " + assetName + ".");
  }

  const cache = model.delivery?.cache === "persistent" ? await openPersistentCache(callbacks) : null;
  const parts = new Array<ArrayBuffer>(asset.parts.length);
  let nextIndex = 0;
  let completed = 0;
  let receivedBytes = 0;
  const started = performance.now();
  const concurrency = Math.max(1, Math.min(6, model.delivery?.fetchConcurrency ?? DEFAULT_CONCURRENCY));
  const downloadWorker = async () => {
    while (true) {
      const index = nextIndex++;
      if (index >= asset.parts!.length) return;
      const partName = asset.parts![index];
      const url = new URL(partName, manifestUrl).toString();
      const { response, cached, persist } = await getCachedOrFetch(url, model.version, cache, callbacks, assetName + " part " + (index + 1));
      const buffer = await readResponse(response, callbacks, completed / asset.parts!.length * 100, 100 / asset.parts!.length);
      await persist;
      if (!buffer.byteLength) throw new Error(assetName + " part " + (index + 1) + " is empty.");
      parts[index] = buffer;
      receivedBytes += buffer.byteLength;
      completed++;
      callbacks.onProgress?.(Math.round(completed / asset.parts!.length * 100));
      report(callbacks, cached ? "asset-part-cache-hit" : "asset-part-downloaded", {
        asset: assetName, part: index + 1, totalParts: asset.parts!.length, bytes: buffer.byteLength,
      });
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, asset.parts.length) }, () => downloadWorker()));
  if (typeof asset.bytes === "number" && receivedBytes !== asset.bytes) {
    throw new Error(assetName + " assembled size mismatch: expected " + asset.bytes + " bytes, received " + receivedBytes + ".");
  }
  const buffer = await new Blob(parts, { type: "application/octet-stream" }).arrayBuffer();
  report(callbacks, "asset-ready", {
    asset: assetName, bytes: buffer.byteLength, parts: asset.parts.length,
    assemblyMs: Number((performance.now() - started).toFixed(1)), source: "github-raw-branch",
  });
  return buffer;
}

/**
 * Resolve an asset through the model manifest and provide one loading/caching
 * contract for same-origin Pages assets and chunked raw-branch assets.
 */
export async function loadModelAssetBuffer(
  modelId: string,
  assetName: string,
  callbacks: AssetCallbacks = {},
): Promise<ArrayBuffer> {
  const manifest = await getModelManifest();
  const model = manifest.models[modelId];
  if (!model || model.source !== "github-release" || model.runtime !== "onnx") {
    throw new Error("The " + modelId + " model manifest entry is missing or incompatible.");
  }
  const strategy = model.delivery?.strategy ?? "pages";
  if (strategy === "pages") return loadPagesAsset(modelId, assetName, model, callbacks);
  if (strategy === "github-raw-branch") return loadChunkedAsset(modelId, assetName, model, callbacks);
  throw new Error("Unsupported model asset delivery strategy: " + String(strategy));
}
