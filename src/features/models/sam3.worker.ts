type Tensor = { data: Float32Array | Uint8Array | BigInt64Array; dims: number[] };
type Session = { inputNames: string[]; outputNames: string[]; run(feeds: Record<string, Tensor>, fetches?: string[]): Promise<Record<string, Tensor>>; release(): Promise<void> };
type Ort = { env: { wasm: { wasmPaths: string }; webgpu?: { adapter?: unknown; powerPreference?: string }; debug?: boolean; logLevel?: string }; Tensor: new (type: string, data: Float32Array | Uint8Array | BigInt64Array, dims: number[]) => Tensor; InferenceSession: { create(source: string | ArrayBuffer, options: Record<string, unknown>): Promise<Session> } };
type Message = { id: number; type: "init" } | { id: number; type: "encode"; bitmap: ImageBitmap } | { id: number; type: "segment"; prompt: string; width: number; height: number } | { id: number; type: "dispose" };
const BASE = "https://huggingface.co/wkentaro/sam3-onnx-models-v0.7.0/resolve/main/";
const IMAGE_URL = BASE + "sam3_image_encoder_fused_fp16.onnx";
const LANGUAGE_URL = BASE + "sam3_language_encoder_fp16.onnx";
const DECODER_URL = BASE + "sam3_decoder_fp16.onnx";
const BPE_URL = "https://raw.githubusercontent.com/wkentaro/osam/main/osam/_models/_clip/bpe_simple_vocab_16e6.txt.gz";
const CACHE_NAME = "maskforge-sam3-models-v1";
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
function patchLimits(id: number) {
  if (limitsPatched) return;
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter: (options?: unknown) => Promise<any> } }).gpu;
  if (!gpu) throw new Error("WebGPU is unavailable.");
  const original = gpu.requestAdapter.bind(gpu);
  gpu.requestAdapter = async options => {
    const adapter = await original(options);
    if (!adapter) return adapter;
    const requestDevice = adapter.requestDevice.bind(adapter);
    adapter.requestDevice = async descriptor => {
      const requiredLimits = { ...(descriptor?.requiredLimits ?? {}) };
      for (const key of ["maxBufferSize", "maxStorageBufferBindingSize"] as const) {
        const supported = adapter.limits[key];
        if (supported > 0) requiredLimits[key] = supported;
      }
      const device = await requestDevice({ ...descriptor, requiredLimits });
      device.lost.then(info => log(id, "WebGPU device lost: " + info.reason + " " + info.message));
      return device;
    };
    return adapter;
  };
  limitsPatched = true;
}
async function cachedBytes(url: string, label: string, id: number): Promise<ArrayBuffer> {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(url);
  if (cached) { log(id, label + " loaded from browser model cache."); return cached.arrayBuffer(); }
  progress(id, "Downloading " + label + "…");
  const response = await fetch(url, { mode: "cors", cache: "force-cache" });
  if (!response.ok) throw new Error(label + " download failed (HTTP " + response.status + ").");
  const total = Number(response.headers.get("content-length")) || 0;
  // Cache the response stream in parallel instead of copying the 771 MiB model
  // buffer a second time just to persist it.
  const cacheWrite = cache.put(url, response.clone()).catch(() => {
    log(id, label + " could not be persisted because browser cache quota is limited; continuing with the downloaded copy.");
  });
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
