/**
 * Load the ONNX Runtime ESM bundle from public/ without asking Vite to treat
 * the public asset as a source-module import. Fetching and importing a Blob
 * URL keeps this compatible with module workers in both dev and production.
 */
export async function loadOnnxRuntimeModule<T>(baseUrl: string): Promise<T> {
  const runtimeBaseUrl = new URL(baseUrl, globalThis.location.origin);
  const moduleUrl = new URL("ort.webgpu.min.mjs", runtimeBaseUrl).toString();
  const response = await fetch(moduleUrl, { cache: "force-cache" });
  if (!response.ok) {
    throw new Error(`ONNX Runtime Web could not be loaded (HTTP ${response.status}): ${moduleUrl}`);
  }

  const source = await response.text();
  if (!source.trim()) throw new Error("The ONNX Runtime Web module is empty.");

  const blobUrl = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
  try {
    return await import(/* @vite-ignore */ blobUrl) as T;
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}
