/**
 * Load ONNX Runtime from a public asset without Vite transforming the public
 * module as part of the source graph.
 *
 * The runtime ESM bundle may reference companion .mjs files relative to
 * import.meta.url. Because the entry module is evaluated from a Blob URL,
 * rewrite those references to the real public/CDN URL before importing it.
 */
export async function loadOnnxRuntimeModule<T>(baseUrl: string): Promise<T> {
  const runtimeBaseUrl = new URL(baseUrl, globalThis.location.origin);
  const moduleUrl = new URL("ort.webgpu.min.mjs", runtimeBaseUrl).toString();
  const response = await fetch(moduleUrl, { cache: "force-cache" });
  if (!response.ok) {
    throw new Error(`ONNX Runtime Web could not be loaded (HTTP ${response.status}): ${moduleUrl}`);
  }

  let source = await response.text();
  if (!source.trim()) throw new Error("The ONNX Runtime Web module is empty.");

  // Preserve native browser resolution for the runtime's companion ESM files.
  // This also prevents relative imports from being resolved against blob: URLs.
  source = source.replace(/\\bimport\\.meta\\.url\\b/g, JSON.stringify(moduleUrl));
  source = source.replace(
    /(\\bfrom\\s*|\\bimport\\s*\\(\\s*)(["'])\\.\\/([^"']+\\.mjs)\\2/g,
    (_match, prefix: string, _quote: string, relativePath: string) =>
      prefix + JSON.stringify(new URL(relativePath, moduleUrl).toString()),
  );

  const blobUrl = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
  try {
    return await import(/* @vite-ignore */ blobUrl) as T;
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}
