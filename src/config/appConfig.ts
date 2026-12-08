/// <reference types="vite/client" />

function readNumber(value: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
}

const localHost = typeof globalThis.location !== "undefined" && (globalThis.location.hostname === "localhost" || globalThis.location.hostname === "127.0.0.1");
// The local setup script pins and downloads this exact runtime build. Do not let
// a stale .env override silently pair it with a different local WASM bundle.
const localRuntimeVersion = "1.31.1";
const runtimeVersion = localHost
  ? localRuntimeVersion
  : import.meta.env.VITE_ONNX_RUNTIME_VERSION?.trim() || localRuntimeVersion;
const runtimeCdn = (import.meta.env.VITE_ONNX_RUNTIME_CDN?.trim() || "https://cdn.jsdelivr.net/npm/onnxruntime-web").replace(/\/$/, "");
const runtimeBaseUrl = localHost ? import.meta.env.BASE_URL + "models/onnxruntime/" : runtimeCdn + "@" + runtimeVersion + "/dist/";

/** Central defaults shared by browser features. VITE_* values are public build-time configuration. */
export const appConfig = {
  appName: import.meta.env.VITE_APP_NAME?.trim() || "MaskForge",
  modelManifestUrl: import.meta.env.VITE_MODEL_MANIFEST_URL?.trim() || "models/manifest.json",
  modelCache: (import.meta.env.VITE_MODEL_CACHE?.trim() || "no-cache") as RequestCache,
  onnxRuntime: {
    version: runtimeVersion,
    packageUrl: runtimeBaseUrl,
    baseUrl: runtimeBaseUrl,
  },
  yolo: {
    confidenceThreshold: readNumber(import.meta.env.VITE_YOLO_CONFIDENCE_THRESHOLD, 0.35, 0.05, 0.95),
    maxCandidates: Math.round(readNumber(import.meta.env.VITE_YOLO_MAX_CANDIDATES, 20, 1, 100)),
    maskThreshold: 0.5,
  },
} as const;

export type ModelManifest = {
  schemaVersion: number;
  models: Record<string, {
    version: string;
    source: "github-release";
    runtime: "onnx" | "onnx-webgpu";
    release: { tag: string; url: string };
    delivery?: {
      strategy: "pages" | "github-raw-branch";
      basePath?: string;
      repository?: string;
      branch?: string;
      manifestUrl?: string;
      cache: "persistent" | "http";
      chunkSizeBytes: number;
      fetchConcurrency: number;
    };
    assets: { webgpu?: string[]; wasmEncoderParts?: string[]; wasmDecoder?: string; default?: string; profile?: string; imageEncoder?: string; languageEncoder?: string; decoder?: string; tokenizer?: string; imageEncoderStandard?: string };
    assetMetadata?: Record<string, { size?: number; sha256?: string }>;
    license: string;
  }>;
};

let manifestPromise: Promise<ModelManifest> | null = null;

/** Fetch and cache the checked-in model manifest once per page session. */
export function getModelManifest(): Promise<ModelManifest> {
  if (!manifestPromise) {
    const base = import.meta.env.BASE_URL.replace(/dev\/$/, "");
    const url = new URL(appConfig.modelManifestUrl.replace(/^\//, ""), new URL(base, globalThis.location.origin)).toString();
    manifestPromise = fetch(url, { cache: appConfig.modelCache })
      .then(async response => {
        if (!response.ok) throw new Error(`Model manifest request failed (HTTP ${response.status}).`);
        return response.json() as Promise<ModelManifest>;
      })
      .catch(error => { manifestPromise = null; throw error; });
  }
  return manifestPromise;
}
