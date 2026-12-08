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
  chunkBytes?: number;
  assets?: Record<string, { parts?: string[]; bytes?: number }>;
};
export type Sam3ResolvedAssets = {
  urls: Record<string, string[]>;
  expectedBytes: Record<string, number[]>;
};

async function fetchManifest(url: string): Promise<Sam3Manifest> {
  let response: Response;
  try {
    response = await fetch(url, { mode: "cors", cache: "no-cache" });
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
 * Always resolve SAM 3 from the published, versioned asset manifest.
 * Local development previously preferred any manifest found under public/models/sam3.
 * A stale or partial local manifest could silently redirect the tokenizer to a
 * different local file than the known-good asset used by GitHub Pages.
 */
export async function resolveSam3AssetUrls(): Promise<Sam3ResolvedAssets> {
  const assetBase = ASSET_BASE;
  const manifest = await fetchManifest(assetBase + "/manifest.json");

  if (!Number.isSafeInteger(manifest.chunkBytes) || (manifest.chunkBytes ?? 0) <= 0) {
    throw new Error("SAM 3 manifest at " + assetBase + "/manifest.json has an invalid chunk size.");
  }
  const resolved: Record<string, string[]> = {};
  const expectedBytes: Record<string, number[]> = {};
  for (const name of Object.values(ASSET_NAMES)) {
    const asset = manifest.assets?.[name];
    const parts = asset?.parts;
    if (!Array.isArray(parts) || !parts.length || parts.some(part => typeof part !== "string" || part.includes("/") || part.includes(".."))
      || !Number.isSafeInteger(asset?.bytes) || (asset?.bytes ?? 0) <= 0) {
      throw new Error("SAM 3 manifest at " + assetBase + "/manifest.json is missing valid parts or byte metadata for " + name + ".");
    }
    const sizes = parts.map((_, index) => index === parts.length - 1
      ? asset!.bytes! - manifest.chunkBytes! * (parts.length - 1)
      : manifest.chunkBytes!);
    if (sizes.some(size => !Number.isSafeInteger(size) || size <= 0)
      || sizes.reduce((sum, size) => sum + size, 0) !== asset!.bytes) {
      throw new Error("SAM 3 manifest has inconsistent chunk sizes for " + name + ".");
    }
    resolved[name] = parts.map(part => assetBase + "/" + encodeURIComponent(part));
    expectedBytes[name] = sizes;
  }
  return { urls: resolved, expectedBytes };
}
