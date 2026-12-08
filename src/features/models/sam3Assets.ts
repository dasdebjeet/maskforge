export const RELEASE_TAG = "sam3-onnx-v0.7.0";
const ASSET_BASE = "https://raw.githubusercontent.com/dasdebjeet/maskforge/sam3-assets";
export const ASSET_NAMES = {
  image: "sam3_image_encoder_fused_fp16.onnx",
  language: "sam3_language_encoder_fp16.onnx",
  decoder: "sam3_decoder_fp16.onnx",
  tokenizer: "bpe_simple_vocab_16e6.txt.gz",
} as const;

type Sam3Manifest = {
  release?: string;
  assets?: Record<string, { parts?: string[]; bytes?: number }>;
};

async function fetchManifest(url: string, local: boolean): Promise<Sam3Manifest> {
  let response: Response;
  try {
    response = await fetch(url, local
      ? { cache: "no-cache" }
      : { mode: "cors", cache: "no-cache" });
  } catch (error) {
    throw new Error("request failed for " + url + ": " + (error instanceof Error ? error.message : String(error)));
  }
  if (!response.ok) throw new Error("HTTP " + response.status + " from " + url);
  let manifest: Sam3Manifest;
  try {
    manifest = await response.json() as Sam3Manifest;
  } catch (error) {
    throw new Error("response from " + url + " was not JSON (content-type: "
      + (response.headers.get("content-type") || "unknown") + "): "
      + (error instanceof Error ? error.message : String(error)));
  }
  if (manifest.release !== RELEASE_TAG || !manifest.assets) {
    throw new Error("manifest at " + url + " does not match pinned release " + RELEASE_TAG);
  }
  return manifest;
}

/**
 * Resolve SAM 3 chunks. A local Vite SPA fallback can return index.html with
 * HTTP 200 for a missing /models/sam3/manifest.json; treat that as unavailable
 * and fall back to the published CORS-readable asset branch.
 */
export async function resolveSam3AssetUrls(): Promise<Record<string, string[]>> {
  const isLocalHost = globalThis.location.hostname === "localhost" || globalThis.location.hostname === "127.0.0.1";
  const localBase = new URL(import.meta.env.BASE_URL + "models/sam3/", globalThis.location.origin).toString().replace(/\/$/, "");
  let assetBase = ASSET_BASE;
  let manifest: Sam3Manifest;

  if (isLocalHost) {
    try {
      manifest = await fetchManifest(localBase + "/manifest.json", true);
      assetBase = localBase;
    } catch (localError) {
      try {
        manifest = await fetchManifest(ASSET_BASE + "/manifest.json", false);
      } catch (remoteError) {
        throw new Error("Local SAM 3 manifest failed (" + (localError instanceof Error ? localError.message : String(localError))
          + "); published manifest fallback also failed (" + (remoteError instanceof Error ? remoteError.message : String(remoteError)) + ").");
      }
    }
  } else {
    manifest = await fetchManifest(ASSET_BASE + "/manifest.json", false);
  }

  const resolved: Record<string, string[]> = {};
  for (const name of Object.values(ASSET_NAMES)) {
    const parts = manifest.assets?.[name]?.parts;
    if (!Array.isArray(parts) || !parts.length || parts.some(part => typeof part !== "string" || part.includes("/") || part.includes(".."))) {
      throw new Error("SAM 3 manifest at " + assetBase + "/manifest.json is missing valid parts for " + name + ".");
    }
    resolved[name] = parts.map(part => assetBase + "/" + encodeURIComponent(part));
  }
  return resolved;
}
