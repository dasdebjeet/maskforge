import { appConfig } from "../../config/appConfig";
type Backend = "webgpu" | "wasm";
type Tensor = { data: Float32Array | BigInt64Array; dims: number[] };
type Session = { inputNames: string[]; outputNames: string[]; run(feeds: Record<string, Tensor>): Promise<Record<string, Tensor>>; release(): Promise<void> };
type Ort = { env: { wasm: { wasmPaths: string; numThreads: number } }; Tensor: new (type: string, data: Float32Array, dims: number[]) => Tensor; InferenceSession: { create(model: ArrayBuffer, options: { executionProviders: Backend[] }): Promise<Session> } };
type Crop = { x: number; y: number; width: number; height: number };
type Message = { id: number; type: "init"; model: ArrayBuffer } | { id: number; type: "predict"; bitmap: ImageBitmap; crop: Crop; width: number; height: number } | { id: number; type: "dispose" };
const ORT_BASE = appConfig.onnxRuntime.baseUrl;
const INPUT_SIZE = 512;
const CLASS_COUNT = 19;
const FACE_CLASSES = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
let ort: Ort | null = null;
let session: Session | null = null;
let queue = Promise.resolve();
const scope = self as unknown as { postMessage(message: unknown, transfer?: Transferable[]): void; onmessage: ((event: MessageEvent<Message>) => void) | null };
function reply(id: number, type: string, payload: Record<string, unknown> = {}, transfer: Transferable[] = []) { scope.postMessage({ id, type, ...payload }, transfer); }
async function loadOrt() {
  if (ort) return ort;
  const moduleUrl = `${ORT_BASE}ort.webgpu.min.mjs`;
  const loaded = await import(/* @vite-ignore */ moduleUrl) as Ort;
  loaded.env.wasm.wasmPaths = ORT_BASE;
  loaded.env.wasm.numThreads = Math.max(1, Math.min(4, navigator.hardwareConcurrency || 2));
  ort = loaded;
  return loaded;
}
async function initialize(id: number, model: ArrayBuffer) {
  await release();
  const runtime = await loadOrt();
  let lastError: unknown;
  for (const backend of (typeof navigator !== "undefined" && "gpu" in navigator ? ["webgpu", "wasm"] : ["wasm"]) as Backend[]) {
    try {
      session = await runtime.InferenceSession.create(model, { executionProviders: [backend] });
      if (!session.inputNames[0] || !session.outputNames[0]) throw new Error("The ONNX file is missing input or output tensors.");
      reply(id, "ready", { backend });
      return;
    } catch (error) {
      lastError = error;
      if (session) await session.release();
      session = null;
    }
  }
  throw new Error(`Could not load this face-parsing ONNX model. ${lastError instanceof Error ? lastError.message : String(lastError)}`);
}
function squareCrop(crop: Crop, width: number, height: number): Crop {
  const side = Math.min(Math.max(crop.width, crop.height), width, height);
  const centerX = crop.x + crop.width / 2;
  const centerY = crop.y + crop.height / 2;
  return { x: Math.max(0, Math.min(width - side, centerX - side / 2)), y: Math.max(0, Math.min(height - side, centerY - side / 2)), width: side, height: side };
}
async function predict(id: number, bitmap: ImageBitmap, crop: Crop, width: number, height: number) {
  if (!session || !ort) throw new Error("Load a compatible face-parsing ONNX model first.");
  const started = performance.now();
  const region = squareCrop(crop, width, height);
  const canvas = new OffscreenCanvas(INPUT_SIZE, INPUT_SIZE);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Could not create the face crop canvas.");
  context.drawImage(bitmap, region.x, region.y, region.width, region.height, 0, 0, INPUT_SIZE, INPUT_SIZE);
  bitmap.close();
  const pixels = context.getImageData(0, 0, INPUT_SIZE, INPUT_SIZE).data;
  const mean = [0.485, 0.456, 0.406], std = [0.229, 0.224, 0.225];
  const plane = INPUT_SIZE * INPUT_SIZE;
  const input = new Float32Array(3 * plane);
  for (let index = 0; index < plane; index += 1) for (let channel = 0; channel < 3; channel += 1) input[channel * plane + index] = (pixels[index * 4 + channel] / 255 - mean[channel]) / std[channel];
  const outputs = await session.run({ [session.inputNames[0]]: new ort.Tensor("float32", input, [1, 3, INPUT_SIZE, INPUT_SIZE]) });
  const output = outputs[session.outputNames[0]];
  if (!output) throw new Error("The face parser returned no output tensor.");
  const dims = output.dims;
  if (dims.length !== 4 || dims[0] !== 1 || dims[1] !== CLASS_COUNT || dims[2] !== dims[3]) throw new Error(`Unexpected output tensor shape: [${dims.join(", ")}]. Expected [1, 19, H, H].`);
  const data = output.data as Float32Array;
  const outputHeight = dims[2], outputWidth = dims[3], pixelsPerClass = outputHeight * outputWidth;
  const mask = new Uint8Array(pixelsPerClass);
  for (let pixel = 0; pixel < pixelsPerClass; pixel += 1) {
    let bestClass = 0, bestScore = data[pixel] ?? Number.NEGATIVE_INFINITY;
    for (let classId = 1; classId < CLASS_COUNT; classId += 1) {
      const score = data[classId * pixelsPerClass + pixel] ?? Number.NEGATIVE_INFINITY;
      if (score > bestScore) { bestScore = score; bestClass = classId; }
    }
    mask[pixel] = FACE_CLASSES.has(bestClass) ? 1 : 0;
  }
  reply(id, "mask", { mask, crop: region, inputSize: outputWidth, inferenceMs: performance.now() - started }, [mask.buffer]);
}
async function release() { const current = session; session = null; if (current) await current.release(); }
scope.onmessage = (event: MessageEvent<Message>) => {
  const message = event.data;
  const task = queue.then(async () => {
    try {
      if (message.type === "init") await initialize(message.id, message.model);
      else if (message.type === "predict") await predict(message.id, message.bitmap, message.crop, message.width, message.height);
      else if (message.type === "dispose") { await release(); reply(message.id, "disposed"); }
    } catch (error) {
      if (message.type === "predict") message.bitmap.close();
      reply(message.id, "error", { message: error instanceof Error ? error.message : String(error) });
    }
  });
  queue = task.then(() => undefined, () => undefined);
};
