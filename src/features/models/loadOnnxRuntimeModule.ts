/**
 * Load ONNX Runtime directly from its public/CDN URL.
 *
 * Keep this as a computed URL with Vite's ignore directive: public assets must
 * not enter Vite's source transform graph. Importing the real URL (rather than
 * copying the module into a Blob URL) preserves import.meta.url, relative ESM
 * imports, and ONNX Runtime's WASM companion-file resolution.
 */
export async function loadOnnxRuntimeModule<T>(baseUrl: string): Promise<T> {
  const runtimeBaseUrl = new URL(baseUrl, globalThis.location.origin);
  const moduleUrl = new URL("ort.webgpu.min.mjs", runtimeBaseUrl).toString();

  try {
    return await import(/* @vite-ignore */ moduleUrl) as T;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error("ONNX Runtime Web module import failed at " + moduleUrl + ": " + detail);
  }
}
