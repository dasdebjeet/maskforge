import { appConfig } from "../../config/appConfig";
import { loadOnnxRuntimeModule } from "./loadOnnxRuntimeModule";
type Tensor = { data: Float32Array | Uint8Array | BigInt64Array; dims: number[] };
type Session = { inputNames: string[]; outputNames: string[]; run(feeds: Record<string, Tensor>, fetches?: string[]): Promise<Record<string, Tensor>>; release(): Promise<void> };
type Ort = { env: { wasm: { wasmPaths: string }; webgpu?: { adapter?: unknown; powerPreference?: string }; debug?: boolean; logLevel?: string }; Tensor: new (type: string, data: Float32Array | Uint8Array | BigInt64Array, dims: number[]) => Tensor; InferenceSession: { create(source: string | ArrayBuffer, options: Record<string, unknown>): Promise<Session> } };
type Message = { id: number; type: "init" } | { id: number; type: "encode"; bitmap: ImageBitmap } | { id: number; type: "segment"; prompt: string; width: number; height: number } | { id: number; type: "dispose" };
const RELEASE_TAG = "sam3-onnx-v0.7.0";
const ASSET_BASE = "https://raw.githubusercontent.com/dasdebjeet/maskforge/sam3-assets";
const ASSET_NAMES = {
  image: "sam3_image_encoder_fused_fp16.onnx",
  language: "sam3_language_encoder_fp16.onnx",
  decoder: "sam3_decoder_fp16.onnx",
  tokenizer: "bpe_simple_vocab_16e6.txt.gz",
};
let releaseAssetsPromise: Promise<Record<string, string[]>> | null = null;

/** Resolve the chunk list published on the dedicated, CORS-readable assets branch. */
async function resolveReleaseAssets(): Promise<Record<string, string[]>> {
  if (!releaseAssetsPromise) {
    releaseAssetsPromise = (async () => {
      const isLocalHost = globalThis.location.hostname === "localhost" || globalThis.location.hostname === "127.0.0.1";
      const localBase = new URL(import.meta.env.BASE_URL + "models/sam3/", globalThis.location.origin).toString().slice(0, -1);
      let assetBase = ASSET_BASE;
      let response: Response;
      if (isLocalHost) {
        response = await fetch(localBase + "/manifest.json", { cache: "no-cache" });
        if (response.ok) assetBase = localBase;
        else response = await fetch(ASSET_BASE + "/manifest.json", { mode: "cors", cache: "no-cache" });
      } else {
        response = await fetch(ASSET_BASE + "/manifest.json", { mode: "cors", cache: "no-cache" });
      }
      if (!response.ok) throw new Error("SAM 3 chunk manifest request failed (HTTP " + response.status + ").");
      const manifest = await response.json() as { release?: string; assets?: Record<string, { parts?: string[]; bytes?: number }> };
      if (manifest.release !== RELEASE_TAG || !manifest.assets) throw new Error("SAM 3 chunk manifest does not match the pinned release " + RELEASE_TAG + ".");
      const resolved: Record<string, string[]> = {};
      for (const name of Object.values(ASSET_NAMES)) {
        const parts = manifest.assets[name]?.parts;
        if (!Array.isArray(parts) || !parts.length || parts.some(part => typeof part !== "string" || part.includes("/") || part.includes(".."))) {
          throw new Error("SAM 3 chunk manifest is missing valid parts for " + name + ".");
        }
        resolved[name] = parts.map(part => assetBase + "/" + encodeURIComponent(part));
      }
      return resolved;
    })().catch(error => { releaseAssetsPromise = null; throw error; });
  }
  try { return await releaseAssetsPromise; }
  catch (error) { throw new Error("Could not resolve SAM 3 chunk assets: " + (error instanceof Error ? error.message : String(error))); }
}

const CACHE_NAME = "maskforge-sam3-models-v7";
const worker = self as unknown as { postMessage(message: unknown, transfer?: Transferable[]): void; onmessage: ((event: MessageEvent<Message>) => void) | null };
let ort: Ort | null = null;
let imageSession: Session | null = null;
let languageSession: Session | null = null;
let decoderSession: Session | null = null;
let imageFeatures: Record<string, Tensor> | null = null;
let tokenizer: { encode(text: string): BigInt64Array } | null = null;
let busy = Promise.resolve();
let limitsPatched = false;
function reply(id: number, type: string, payload: Record<string, unknown> = {}, transfer: Transferable[] = []) { worker.postMessage({ id, type, ...payload }, transfer); }
function log(id: number, message: string) { reply(id, "log", { message }); }
function progress(id: number, message: string, percent?: number) { reply(id, "progress", { message, progress: percent }); }
function isWindowsPlatform() {
  return /Windows/i.test(navigator.userAgent);
}
function patchLimits(id: number) {
  if (limitsPatched) return;
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter: (options?: unknown) => Promise<any> } }).gpu;
  if (!gpu) throw new Error("WebGPU is unavailable.");
  const original = gpu.requestAdapter.bind(gpu);
  gpu.requestAdapter = async options => {
    // Chromium currently ignores powerPreference on Windows and emits a console warning.
    // Strip it for every caller, including ONNX Runtime's internal adapter requests.
    const adapterOptions = isWindowsPlatform() && options && typeof options === "object"
      ? Object.fromEntries(Object.entries(options as Record<string, unknown>).filter(([key]) => key !== "powerPreference"))
      : options;
    const adapter = await original(adapterOptions);
    if (!adapter) return adapter;
    const requestDevice = adapter.requestDevice.bind(adapter);
    adapter.requestDevice = async (descriptor?: { requiredLimits?: Record<string, number> }) => {
      const requiredLimits = { ...(descriptor?.requiredLimits ?? {}) };
      for (const key of ["maxBufferSize", "maxStorageBufferBindingSize"] as const) {
        const supported = adapter.limits[key];
        if (supported > 0) requiredLimits[key] = supported;
      }
      const device = await requestDevice({ ...descriptor, requiredLimits });
      device.lost.then((info: { reason: string; message: string }) => log(id, "WebGPU device lost: " + info.reason + " " + info.message));
      return device;
    };
    return adapter;
  };
  limitsPatched = true;
}
async function cachedBytes(url: string, label: string, id: number): Promise<ArrayBuffer> {
  let cache: Cache | null = null;
  try { cache = await caches.open(CACHE_NAME); } catch { log(id, "Persistent browser cache is unavailable; using the normal HTTP cache."); }
  const cached = cache ? await cache.match(url).catch(() => undefined) : undefined;
  if (cached) { log(id, label + " loaded from browser model cache."); return cached.arrayBuffer(); }
  progress(id, "Downloading " + label + "…");
  let response: Response;
  try { response = await fetch(url, { mode: "cors", cache: "force-cache",  }); }
  catch (error) { throw new Error(label + " could not be fetched from the MaskForge chunked asset branch URL. URL: " + url + ". " + (error instanceof Error ? error.message : String(error))); }
  if (!response.ok) throw new Error(label + " download failed (HTTP " + response.status + "). URL: " + url);
  const total = Number(response.headers.get("content-length")) || 0;
  // Cache the response stream in parallel instead of copying the 771 MiB model
  // buffer a second time just to persist it.
  const cacheWrite = cache ? cache.put(url, response.clone()).catch(() => {
    log(id, label + " could not be persisted because browser cache quota is limited; continuing with the downloaded copy.");
  }) : Promise.resolve();
  const reader = response.body?.getReader();
  if (!reader) {
    const bytes = await response.arrayBuffer();
    await cacheWrite;
    return bytes;
  }
  const chunks: Uint8Array[] = [];
  let received = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      received += value.byteLength;
      progress(id, total ? "Downloading " + label + " · " + Math.round(received / total * 100) + "%" : "Downloading " + label + " · " + (received / 1048576).toFixed(0) + " MiB", total ? Math.round(received / total * 100) : undefined);
    }
  }
  const bytes = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  await cacheWrite;
  log(id, label + " downloaded (" + (received / 1048576).toFixed(1) + " MiB).");
  return bytes.buffer;

}
/** Fetch at most three chunks concurrently, preserve their order, and cache each part independently. */
async function cachedObjectUrl(urls: string[], label: string, id: number): Promise<string> {
  let cache: Cache | null = null;
  try { cache = await caches.open(CACHE_NAME); }
  catch { log(id, "Persistent browser cache is unavailable; continuing without it."); }

  const parts = new Array<ArrayBuffer>(urls.length);
  let nextIndex = 0;
  let completed = 0;
  let received = 0;
  const started = performance.now();
  const downloadWorker = async () => {
    while (true) {
      const index = nextIndex++;
      if (index >= urls.length) return;
      const url = urls[index];
      let response = cache ? await cache.match(url).catch(() => undefined) : undefined;
      if (response) {
        log(id, label + " part " + (index + 1) + "/" + urls.length + " cache hit.");
      } else {
        progress(id, "Downloading " + label + " · part " + (index + 1) + "/" + urls.length + "…");
        try { response = await fetch(url, { mode: "cors", cache: "force-cache" }); }
        catch (error) { throw new Error(label + " part " + (index + 1) + " could not be fetched: " + (error instanceof Error ? error.message : String(error))); }
        if (!response.ok) throw new Error(label + " part " + (index + 1) + " download failed (HTTP " + response.status + ").");
        if (cache) await cache.put(url, response.clone()).catch(() => log(id, label + " part " + (index + 1) + " could not be cached; continuing without persistent caching."));
      }
      const bytes = await response.arrayBuffer();
      if (!bytes.byteLength) throw new Error(label + " part " + (index + 1) + " is empty.");
      parts[index] = bytes;
      completed++;
      received += bytes.byteLength;
      progress(id, "Loading " + label + " · " + completed + "/" + urls.length + " parts (" + (received / 1048576).toFixed(0) + " MiB)", Math.round(completed / urls.length * 100));
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, urls.length) }, () => downloadWorker()));
  const totalBytes = parts.reduce((sum, part) => sum + part.byteLength, 0);
  if (!totalBytes) throw new Error(label + " download returned an empty file.");
  const blob = new Blob(parts, { type: "application/octet-stream" });
  log(id, label + " ready · " + (blob.size / 1048576).toFixed(1) + " MiB across " + urls.length + " parts · " + (performance.now() - started).toFixed(0) + " ms.");
  return URL.createObjectURL(blob);
}
async function createTokenizer(id: number, assetUrls: Record<string, string[]>) {
  const gz = await cachedBytes(assetUrls[ASSET_NAMES.tokenizer][0], "CLIP tokenizer vocabulary", id);
  const stream = new Blob([gz]).stream().pipeThrough(new DecompressionStream("gzip"));
  const text = await new Response(stream).text();
  const lines = text.split("\n").slice(1, 49152 - 256 - 2 + 1);
  const merges = lines.map(line => line.trim().split(" ")).filter(pair => pair.length === 2);
  const initial: number[] = [...Array(94)].map((_, i) => i + 33).concat([...Array(12)].map((_, i) => i + 161), [...Array(82)].map((_, i) => i + 174));
  const byteValues = [...initial];
  const codepoints = [...initial];
  let n = 0;
  for (let b = 0; b < 256; b++) if (!byteValues.includes(b)) { byteValues.push(b); codepoints.push(256 + n++); }
  const byteMap = new Map(byteValues.map((value, index) => [value, String.fromCharCode(codepoints[index])]));
  const vocabChars = codepoints.map(value => String.fromCharCode(value));
  const all = [...vocabChars, ...vocabChars.map(value => value + "</w>"), ...merges.map(pair => pair.join("")), "<|startoftext|>", "<|endoftext|>"];
  const encoder = new Map(all.map((value, index) => [value, index]));
  const ranks = new Map(merges.map((pair, index) => [pair.join(" "), index]));
  const cache = new Map<string, string>();
  function bpe(token: string) {
    const known = cache.get(token); if (known) return known;
    let word = [...token.slice(0, -1), token.slice(-1) + "</w>"];
    while (word.length > 1) {
      let best = Infinity; let pair: [string, string] | null = null;
      for (let i = 0; i < word.length - 1; i++) { const rank = ranks.get(word[i] + " " + word[i + 1]); if (rank !== undefined && rank < best) { best = rank; pair = [word[i], word[i + 1]]; } }
      if (!pair) break;
      const next: string[] = [];
      for (let i = 0; i < word.length; i++) { if (i < word.length - 1 && word[i] === pair[0] && word[i + 1] === pair[1]) { next.push(pair[0] + pair[1]); i++; } else next.push(word[i]); }
      word = next;
    }
    const result = word.join(" "); cache.set(token, result); return result;
  }
  return { encode(input: string) {
    const cleaned = input.trim().replace(/\s+/g, " ").toLowerCase();
    const pieces = cleaned.match(/'s|'t|'re|'ve|'m|'ll|'d|[\p{L}]+|[\p{N}]+|[^\s\p{L}\p{N}]+/gu) ?? [];
    const ids: number[] = [];
    for (const piece of pieces) {
      const mapped = [...new TextEncoder().encode(piece)].map(byte => byteMap.get(byte) ?? "").join("");
      for (const token of bpe(mapped).split(" ")) { const tokenId = encoder.get(token); if (tokenId === undefined) throw new Error("Tokenizer vocabulary missing token: " + token); ids.push(tokenId); }
    }
    const output = new Array<bigint>(32).fill(0n); output[0] = 49406n;
    ids.slice(0, 30).forEach((tokenId, index) => { output[index + 1] = BigInt(tokenId); });
    output[Math.min(ids.length + 1, 31)] = 49407n;
    return BigInt64Array.from(output);
  } };
}
async function initialize(id: number) {
  if (imageSession && languageSession && decoderSession && tokenizer) { reply(id, "ready", { backend: "webgpu", cached: true }); return; }
  if (imageSession || languageSession || decoderSession) await release();
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter: (options?: unknown) => Promise<any> } }).gpu;
  if (!gpu) throw new Error("WebGPU is unavailable. Use a recent desktop Chrome or Edge browser.");
  patchLimits(id);
  progress(id, "Loading ONNX Runtime Web 1.31.1…");
  const runtimeBase = appConfig.onnxRuntime.baseUrl;
  ort = await loadOnnxRuntimeModule<Ort>(runtimeBase);
  ort.env.wasm.wasmPaths = new URL(runtimeBase, self.location.origin).toString();
  ort.env.debug = false;
  const windowsPlatform = isWindowsPlatform();
  const adapter = await gpu.requestAdapter(windowsPlatform ? undefined : { powerPreference: "high-performance" });
  if (!adapter) throw new Error("No WebGPU adapter is available.");
  if (ort.env.webgpu) {
    ort.env.webgpu.adapter = adapter;
    if (!windowsPlatform) ort.env.webgpu.powerPreference = "high-performance";
  }
  log(id, windowsPlatform
    ? "ONNX Runtime Web 1.31.1 loaded; default WebGPU adapter selected on Windows."
    : "ONNX Runtime Web 1.31.1 loaded; high-performance WebGPU adapter selected.");
  const assetUrls = await resolveReleaseAssets();
  log(id, "Resolved chunked SAM 3 assets from the MaskForge sam3-assets branch for release " + RELEASE_TAG + ".");
  tokenizer = await createTokenizer(id, assetUrls);
  const imageUrl = await cachedObjectUrl(assetUrls[ASSET_NAMES.image], "SAM 3 FP16 fused image encoder", id);
  progress(id, "Creating SAM 3 image encoder session…");
  const imageSessionStarted = performance.now();
  try { imageSession = await ort.InferenceSession.create(imageUrl, { executionProviders: ["webgpu"], graphOptimizationLevel: "disabled", logSeverityLevel: 3 }); }
  finally { URL.revokeObjectURL(imageUrl); }
  log(id, "SAM 3 fused FP16 image encoder session ready in " + (performance.now() - imageSessionStarted).toFixed(0) + " ms.");
  const languageUrl = await cachedObjectUrl(assetUrls[ASSET_NAMES.language], "SAM 3 FP16 language encoder", id);
  progress(id, "Creating language encoder session…");
  const languageSessionStarted = performance.now();
  try { languageSession = await ort.InferenceSession.create(languageUrl, { executionProviders: ["webgpu"], graphOptimizationLevel: "all", logSeverityLevel: 3 }); }
  finally { URL.revokeObjectURL(languageUrl); }
  log(id, "SAM 3 language encoder session ready in " + (performance.now() - languageSessionStarted).toFixed(0) + " ms.");
  const decoderUrl = await cachedObjectUrl(assetUrls[ASSET_NAMES.decoder], "SAM 3 FP16 decoder", id);
  progress(id, "Creating mask decoder session…");
  const decoderSessionStarted = performance.now();
  try { decoderSession = await ort.InferenceSession.create(decoderUrl, { executionProviders: ["webgpu"], graphOptimizationLevel: "all", logSeverityLevel: 3 }); }
  finally { URL.revokeObjectURL(decoderUrl); }
  log(id, "SAM 3 decoder session ready in " + (performance.now() - decoderSessionStarted).toFixed(0) + " ms.");
  reply(id, "ready", { backend: "webgpu", cached: false });
}
function makeImageTensor(bitmap: ImageBitmap) {
  const canvas = new OffscreenCanvas(1008, 1008);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Could not create the SAM 3 preprocessing canvas.");
  context.imageSmoothingEnabled = true; context.imageSmoothingQuality = "high";
  context.drawImage(bitmap, 0, 0, 1008, 1008);
  const rgba = context.getImageData(0, 0, 1008, 1008).data;
  const plane = 1008 * 1008; const data = new Uint8Array(plane * 3);
  for (let i = 0; i < plane; i++) { data[i] = rgba[i * 4]; data[plane + i] = rgba[i * 4 + 1]; data[plane * 2 + i] = rgba[i * 4 + 2]; }
  return new ort!.Tensor("uint8", data, [3, 1008, 1008]);
}
async function encode(id: number, bitmap: ImageBitmap) {
  if (!imageSession) throw new Error("Initialize SAM 3 before encoding an image.");
  progress(id, "Encoding image…");
  const started = performance.now();
  const tensor = makeImageTensor(bitmap);
  imageFeatures = await imageSession.run({ image: tensor }, ["vision_pos_enc_2", "backbone_fpn_0", "backbone_fpn_1", "backbone_fpn_2"]);
  bitmap.close();
  log(id, "Image encoder completed in " + (performance.now() - started).toFixed(0) + " ms.");
  reply(id, "encoded", { encoderMs: performance.now() - started });
}
async function segment(id: number, prompt: string, width: number, height: number) {
  if (!languageSession || !decoderSession || !imageFeatures || !tokenizer || !ort) throw new Error("Initialize SAM 3 and encode the image first.");
  const cleanPrompt = prompt.trim();
  if (!cleanPrompt) throw new Error("Enter a text prompt.");
  progress(id, "Encoding text prompt…");
  const tokens = new ort.Tensor("int64", tokenizer.encode(cleanPrompt), [1, 32]);
  const languageOutput = await languageSession.run({ tokens });
  const languageMask = languageOutput[languageSession.outputNames[0]];
  const languageFeatures = languageOutput[languageSession.outputNames[1]];
  progress(id, "Generating instance masks…");
  const slots = 16;
  const feeds: Record<string, Tensor> = {
    vision_pos_enc_2: imageFeatures.vision_pos_enc_2,
    backbone_fpn_0: imageFeatures.backbone_fpn_0,
    backbone_fpn_1: imageFeatures.backbone_fpn_1,
    backbone_fpn_2: imageFeatures.backbone_fpn_2,
    language_mask: languageMask,
    language_features: languageFeatures,
    box_coords: new ort.Tensor("float32", new Float32Array(slots * 4), [slots, 1, 4]),
    box_labels: new ort.Tensor("int64", new BigInt64Array(slots).fill(1n), [slots, 1]),
    box_masks: new ort.Tensor("bool", new Uint8Array(slots).fill(1), [1, slots]),
  };
  const started = performance.now();
  const output = await decoderSession.run(feeds, ["boxes", "scores", "masks"]);
  const dims = output.masks.dims;
  const count = dims[0]; const maskHeight = dims[dims.length - 2]; const maskWidth = dims[dims.length - 1];
  const maskValues = output.masks.data as Float32Array;
  const scores = output.scores.data as Float32Array;
  const boxes = output.boxes.data as Float32Array;
  const candidates: Array<{ mask: Uint8Array; score: number; box: { x: number; y: number; width: number; height: number } | null }> = [];
  for (let index = 0; index < count; index++) {
    const score = Number(scores[index] ?? 0);
    if (!Number.isFinite(score) || score < 0.25) continue;
    const mask = new Uint8Array(width * height);
    const offset = index * maskWidth * maskHeight;
    for (let y = 0; y < height; y++) {
      const fy = y * (maskHeight - 1) / Math.max(1, height - 1);
      const y0 = Math.floor(fy); const y1 = Math.min(maskHeight - 1, y0 + 1); const wy = fy - y0;
      for (let x = 0; x < width; x++) {
        const fx = x * (maskWidth - 1) / Math.max(1, width - 1);
        const x0 = Math.floor(fx); const x1 = Math.min(maskWidth - 1, x0 + 1); const wx = fx - x0;
        const top = maskValues[offset + y0 * maskWidth + x0] * (1 - wx) + maskValues[offset + y0 * maskWidth + x1] * wx;
        const bottom = maskValues[offset + y1 * maskWidth + x0] * (1 - wx) + maskValues[offset + y1 * maskWidth + x1] * wx;
        if (top * (1 - wy) + bottom * wy > 0.5) mask[y * width + x] = 1;
      }
    }
    const boxOffset = index * 4;
    const raw = Array.from(boxes.slice(boxOffset, boxOffset + 4)).map(Number);
    const box = raw.length === 4 && raw.every(Number.isFinite)
      ? { x: Math.max(0, raw[0] * width), y: Math.max(0, raw[1] * height), width: raw[2] * width, height: raw[3] * height }
      : null;
    candidates.push({ mask, score, box });
  }
  candidates.sort((a, b) => b.score - a.score);
  const transfer = candidates.map(candidate => candidate.mask.buffer as ArrayBuffer);
  reply(id, "candidates", { candidates, inferenceMs: performance.now() - started, prompt: cleanPrompt }, transfer);
}
async function release() {
  imageFeatures = null;
  const sessions = [imageSession, languageSession, decoderSession];
  imageSession = null; languageSession = null; decoderSession = null;
  await Promise.all(sessions.filter((session): session is Session => Boolean(session)).map(session => session.release()));
}
worker.onmessage = event => {
  const message = event.data;
  const task = busy.then(async () => {
    try {
      if (message.type === "init") await initialize(message.id);
      else if (message.type === "encode") await encode(message.id, message.bitmap);
      else if (message.type === "segment") await segment(message.id, message.prompt, message.width, message.height);
      else if (message.type === "dispose") { await release(); reply(message.id, "disposed"); }
    } catch (error) {
      reply(message.id, "error", { stage: message.type, message: error instanceof Error ? error.message : String(error) });
    }
  });
  busy = task.then(() => undefined, () => undefined);
};
