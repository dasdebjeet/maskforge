import { appConfig } from "../../config/appConfig";
import { loadOnnxRuntimeModule } from "./loadOnnxRuntimeModule";
type Backend = "webgpu" | "wasm";
type TensorLike = { data: Float32Array | Uint8Array; dims: number[]; type?: string };
type InputTensorMetadata = { name: string; isTensor: boolean; shape: readonly (number | string)[]; type?: string };
type SessionLike = {
  inputNames: string[];
  outputNames: string[];
  inputMetadata?: readonly InputTensorMetadata[];
  run(feeds: Record<string, TensorLike>): Promise<Record<string, TensorLike>>;
  release(): Promise<void>;
};
type OrtLike = {
  env: { wasm: { wasmPaths: string; numThreads: number } };
  Tensor: new (type: string, data: Float32Array, dims: number[]) => TensorLike;
  InferenceSession: { create(model: ArrayBuffer, options: { executionProviders: Backend[]; logSeverityLevel: number }): Promise<SessionLike> };
};
type RequestMessage =
  | { id: number; type: "init"; model: ArrayBuffer; classNames?: string[] }
  | { id: number; type: "predict"; bitmap: ImageBitmap; threshold: number; classIndices?: number[] }
  | { id: number; type: "dispose" };
type Candidate = {
  query: number;
  classIndex: number;
  score: number;
  box: { x: number; y: number; width: number; height: number };
  mask: Uint8Array;
  qualityWarnings: string[];
};
let ort: OrtLike | null = null;
let session: SessionLike | null = null;
let backend: Backend | null = null;
let outputContract: "yolo26-nms-free" | "yolo11-raw" | "yoloe-raw" | null = null;
let modelClassNames: string[] = [];
let inputName = "";
let inputWidth = 0;
let inputHeight = 0;
const scope = self as unknown as { onmessage: ((event: MessageEvent<RequestMessage>) => void) | null; postMessage(message: unknown, transfer?: Transferable[]): void };
const ORT_BASE = appConfig.onnxRuntime.baseUrl;
function reply(id: number, type: string, payload: Record<string, unknown> = {}, transfer: Transferable[] = []) {
  scope.postMessage({ id, type, ...payload }, transfer);
}
async function loadRuntime(): Promise<OrtLike> {
  if (ort) return ort;
  const loaded = await loadOnnxRuntimeModule<OrtLike>(ORT_BASE);
  loaded.env.wasm.wasmPaths = new URL(ORT_BASE, self.location.origin).toString();
  loaded.env.wasm.numThreads = self.crossOriginIsolated ? Math.max(1, Math.min(4, navigator.hardwareConcurrency || 2)) : 1;
  ort = loaded;
  return loaded;
}
async function initialize(id: number, model: ArrayBuffer, classNames: string[] = []) {
  modelClassNames = classNames;
  const runtime = await loadRuntime();
  if (session) { await session.release(); session = null; }
  const attempts: Backend[] = "gpu" in navigator ? ["webgpu", "wasm"] : ["wasm"];
  let lastError: unknown;
  for (const candidate of attempts) {
    let next: SessionLike | null = null;
    try {
      next = await runtime.InferenceSession.create(model, { executionProviders: [candidate], logSeverityLevel: 3 });
      if (next.inputNames.length !== 1) throw new Error(`Expected one image input, found ${next.inputNames.length}.`);
      const name = next.inputNames[0];
      // ONNX Runtime Web exposes inputMetadata as an array of ValueMetadata; it is not keyed by input name.
      // Its tensor shape is exposed as `shape` (not `dimensions`).
      const inputMetadata = next.inputMetadata?.find(value => value.name === name);
      const dims = inputMetadata?.isTensor ? inputMetadata.shape : [];
      const height = dims[2];
      const width = dims[3];
      if (inputMetadata?.type && inputMetadata.type !== "float32") throw new Error("Select an FP32 YOLO26-seg ONNX export; FP16 input is not supported by this first adapter.");
      if (dims.length !== 4 || dims[0] !== 1 || dims[1] !== 3
        || typeof height !== "number" || typeof width !== "number"
        || !Number.isInteger(height) || !Number.isInteger(width)) {
        const observed = inputMetadata?.isTensor ? `${inputMetadata.type} [${dims.join(", ")}]` : "missing or non-tensor metadata";
        throw new Error(`Unsupported YOLO input (${observed}). Expected static FP32 [1, 3, height, width] NCHW RGB.`);
      }
      if (next.outputNames.length < 2) throw new Error("Unsupported YOLO segmentation export: expected detection rows and mask prototypes.");
      const sample = await next.run({ [name]: new runtime.Tensor("float32", new Float32Array(3 * height * width), [1, 3, height, width]) });
      const outputs = Object.values(sample);
      const expectedRawChannels = 4 + classNames.length + 32;
      const rows = outputs.find(value => value.dims.length === 3 && value.dims[0] === 1
        && (value.dims[2] === 38 || value.dims[1] === 116 || (classNames.length > 0 && value.dims[1] === expectedRawChannels)));
      const proto = outputs.find(value => value.dims.length === 4 && value.dims[0] === 1 && value.dims[1] === 32);
      if (!rows || !proto || !(rows.data instanceof Float32Array) || !(proto.data instanceof Float32Array)) throw new Error("Unsupported segmentation output. Expected YOLO26 [1,N,38] or YOLO11 [1,116,N] plus [1,32,H,W] prototypes.");
      const detectedContract = rows.dims[2] === 38 ? "yolo26-nms-free" : classNames.length ? "yoloe-raw" : "yolo11-raw";
      session = next;
      next = null;
      inputName = name;
      inputHeight = height;
      inputWidth = width;
      backend = candidate;
      outputContract = detectedContract;
      reply(id, "ready", { backend: candidate, inputWidth, inputHeight, contract: detectedContract });
      return;
    } catch (error) {
      if (next) { try { await next.release(); } catch { /* ignore failed-session cleanup */ } }
      lastError = error;
      if (candidate === "webgpu") reply(id, "fallback", { message: "WebGPU unavailable for this checkpoint; trying WASM." });
    }
  }
  throw new Error(`YOLO could not initialize. ${lastError instanceof Error ? lastError.message : String(lastError)}`);
}
function sigmoid(value: number) { return 1 / (1 + Math.exp(-value)); }
function bilinear(data: Float32Array, offset: number, width: number, height: number, x: number, y: number) {
  const sx = Math.max(0, Math.min(width - 1, x));
  const sy = Math.max(0, Math.min(height - 1, y));
  const x0 = Math.floor(sx), y0 = Math.floor(sy);
  const x1 = Math.min(x0 + 1, width - 1), y1 = Math.min(y0 + 1, height - 1);
  const fx = sx - x0, fy = sy - y0;
  const a = data[offset + y0 * width + x0] * (1 - fx) + data[offset + y0 * width + x1] * fx;
  const b = data[offset + y1 * width + x0] * (1 - fx) + data[offset + y1 * width + x1] * fx;
  return a * (1 - fy) + b * fy;
}
async function predict(id: number, bitmap: ImageBitmap, threshold: number, classIndices?: number[]) {
  if (!session || !ort || !backend) throw new Error("Load a compatible YOLO26-seg ONNX model first.");
  const scale = Math.min(inputWidth / bitmap.width, inputHeight / bitmap.height);
  const resizedWidth = Math.round(bitmap.width * scale);
  const resizedHeight = Math.round(bitmap.height * scale);
  const padX = Math.floor((inputWidth - resizedWidth) / 2);
  const padY = Math.floor((inputHeight - resizedHeight) / 2);
  const canvas = new OffscreenCanvas(inputWidth, inputHeight);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Could not create the YOLO preprocessing canvas.");
  context.fillStyle = "rgb(114,114,114)";
  context.fillRect(0, 0, inputWidth, inputHeight);
  context.drawImage(bitmap, padX, padY, resizedWidth, resizedHeight);
  const pixels = context.getImageData(0, 0, inputWidth, inputHeight).data;
  const plane = inputWidth * inputHeight;
  const input = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i++) for (let channel = 0; channel < 3; channel++) {
    input[channel * plane + i] = pixels[i * 4 + channel] / 255;
  }
  const output = await session.run({ [inputName]: new ort.Tensor("float32", input, [1, 3, inputHeight, inputWidth]) });
  const tensors = Object.values(output);
  const rowsTensor = tensors.find(value => value.dims.length === 3 && value.dims[0] === 1
    && (outputContract === "yolo26-nms-free" ? value.dims[2] === 38
      : value.dims[1] === (outputContract === "yoloe-raw" ? 4 + modelClassNames.length + 32 : 116)));
  const protoTensor = tensors.find(value => value.dims.length === 4 && value.dims[0] === 1 && value.dims[1] === 32);
  const rows = rowsTensor?.data as Float32Array | undefined;
  const protos = protoTensor?.data as Float32Array | undefined;
  if (!rows || !protos || !rowsTensor || !protoTensor || !(rowsTensor.data instanceof Float32Array) || !(protoTensor.data instanceof Float32Array)) {
    bitmap.close();
    throw new Error("YOLO output tensors changed after initialization; expected the selected model output contract and [1,32,H,W] prototypes.");
  }
  const protoHeight = protoTensor.dims[2];
  const protoWidth = protoTensor.dims[3];
  const selected: Array<{ query: number; classIndex: number; score: number; values: Float32Array }> = [];
  let aboveThreshold = 0;
  let validBoxes = 0;
  let emptyMasks = 0;
  let maxScore = -Infinity;
  if (outputContract === "yolo11-raw" || outputContract === "yoloe-raw") {
    const count = rowsTensor.dims[2];
    const classCount = rowsTensor.dims[1] - 4 - 32;
    if (classCount < 1) throw new Error("YOLO11 output does not contain class scores and 32 mask coefficients.");
    for (let query = 0; query < count; query++) {
      const value = new Float32Array(38);
      const read = (channel: number) => rows[channel * count + query];
      const cx = read(0), cy = read(1), width = read(2), height = read(3);
      let classIndex = -1, score = -Infinity;
      for (let cls = 0; cls < classCount; cls++) {
        if (classIndices && !classIndices.includes(cls)) continue;
        const candidateScore = read(4 + cls);
        if (candidateScore > score) { score = candidateScore; classIndex = cls; }
      }
      value[0] = cx - width / 2; value[1] = cy - height / 2;
      value[2] = cx + width / 2; value[3] = cy + height / 2;
      value[4] = score; value[5] = classIndex;
      for (let channel = 0; channel < 32; channel++) value[6 + channel] = read(4 + classCount + channel);
      if (Number.isFinite(score)) maxScore = Math.max(maxScore, score);
      if (Number.isFinite(score) && score >= threshold && width > 0 && height > 0) {
        aboveThreshold++;
        selected.push({ query, classIndex, score, values: value });
      }
    }
    selected.sort((a, b) => b.score - a.score);
    const kept: typeof selected = [];
    const iouThreshold = 0.45;
    const iou = (a: Float32Array, b: Float32Array) => {
      const left = Math.max(a[0], b[0]), top = Math.max(a[1], b[1]);
      const right = Math.min(a[2], b[2]), bottom = Math.min(a[3], b[3]);
      const intersection = Math.max(0, right - left) * Math.max(0, bottom - top);
      const areaA = Math.max(0, a[2] - a[0]) * Math.max(0, a[3] - a[1]);
      const areaB = Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
      return intersection / Math.max(1e-6, areaA + areaB - intersection);
    };
    for (const item of selected) {
      if (kept.some(existing => existing.classIndex === item.classIndex && iou(existing.values, item.values) > iouThreshold)) continue;
      kept.push(item);
      if (kept.length >= appConfig.yolo.maxCandidates) break;
    }
    selected.splice(0, selected.length, ...kept);
  } else {
    const count = rowsTensor.dims[1];
    for (let query = 0; query < count; query++) {
      const offset = query * 38;
      const values = rows.slice(offset, offset + 38);
      const score = values[4], classIndex = Math.round(values[5]);
      if (classIndices && !classIndices.includes(classIndex)) continue;
      if (Number.isFinite(score)) maxScore = Math.max(maxScore, score);
      if (Number.isFinite(score) && score >= threshold && Number.isFinite(classIndex) && classIndex >= 0) {
        aboveThreshold++;
        selected.push({ query, classIndex, score, values });
      }
    }
    selected.sort((a, b) => b.score - a.score);
  }
  const candidates: Candidate[] = [];
  for (const item of selected.slice(0, appConfig.yolo.maxCandidates)) {
    const row = item.values;
    const x1m = row[0], y1m = row[1];
    const x2m = row[2], y2m = row[3];
    if (![x1m, y1m, x2m, y2m].every(Number.isFinite) || x2m <= x1m || y2m <= y1m) continue;
    const x1 = Math.max(0, Math.min(bitmap.width, (x1m - padX) / scale));
    const y1 = Math.max(0, Math.min(bitmap.height, (y1m - padY) / scale));
    const x2 = Math.max(0, Math.min(bitmap.width, (x2m - padX) / scale));
    const y2 = Math.max(0, Math.min(bitmap.height, (y2m - padY) / scale));
    if (x2 <= x1 || y2 <= y1) continue;
    validBoxes++;
    const protoLogits = new Float32Array(protoWidth * protoHeight);
    for (let py = 0; py < protoHeight; py++) for (let px = 0; px < protoWidth; px++) {
      let value = 0;
      const p = py * protoWidth + px;
      for (let channel = 0; channel < 32; channel++) {
        value += row[6 + channel] * protos[channel * protoWidth * protoHeight + p];
      }
      protoLogits[p] = sigmoid(value);
    }
    const mask = new Uint8Array(bitmap.width * bitmap.height);
    let foreground = 0;
    for (let py = Math.max(0, Math.floor(y1)); py < Math.min(bitmap.height, Math.ceil(y2)); py++) {
      for (let px = Math.max(0, Math.floor(x1)); px < Math.min(bitmap.width, Math.ceil(x2)); px++) {
        const modelX = px * scale + padX;
        const modelY = py * scale + padY;
        const protoX = (modelX / inputWidth) * protoWidth - 0.5;
        const protoY = (modelY / inputHeight) * protoHeight - 0.5;
        if (bilinear(protoLogits, 0, protoWidth, protoHeight, protoX, protoY) >= appConfig.yolo.maskThreshold) {
          mask[py * bitmap.width + px] = 1;
          foreground++;
        }
      }
    }
    if (!foreground) { emptyMasks++; continue; }
    const imageArea = bitmap.width * bitmap.height;
    const boxArea = Math.max(1, (x2 - x1) * (y2 - y1));
    const maskCoverage = foreground / imageArea;
    const boxFillRatio = foreground / boxArea;
    const qualityWarnings: string[] = [];
    if (maskCoverage < 0.001) qualityWarnings.push("Very small mask; check for a partial detection.");
    if (maskCoverage > 0.85) qualityWarnings.push("Mask covers most of the image; check for background inclusion.");
    if (boxFillRatio < 0.05) qualityWarnings.push("Sparse mask inside its bounding box; inspect the mask edges.");
    if (item.score < Math.min(0.95, threshold + 0.08)) qualityWarnings.push("Confidence is close to the selected threshold.");
    candidates.push({
      ...item,
      box: { x: x1, y: y1, width: x2 - x1, height: y2 - y1 },
      mask,
      qualityWarnings,
    });
  }
  bitmap.close();
  const transfer = candidates.map(item => item.mask.buffer);
  const rawRows = outputContract === "yolo26-nms-free" ? rowsTensor.dims[1] : rowsTensor.dims[2];
  reply(id, "predictions", {
    candidates,
    diagnostics: {
      outputContract,
      rawRows,
      aboveThreshold,
      validBoxes,
      emptyMasks,
      maxScore: Number.isFinite(maxScore) ? maxScore : null,
    },
  }, transfer);
}
let queue = Promise.resolve();
scope.onmessage = event => {
  const message = event.data;
  const task = queue.then(async () => {
    try {
      if (message.type === "init") await initialize(message.id, message.model, message.classNames);
      else if (message.type === "predict") await predict(message.id, message.bitmap, message.threshold, message.classIndices);
      else if (message.type === "dispose") { await session?.release(); session = null; outputContract = null; modelClassNames = []; reply(message.id, "disposed"); }
    } catch (error) {
      reply(message.id, "error", { message: error instanceof Error ? error.message : String(error), stage: message.type });
    }
  });
  queue = task.then(() => undefined, () => undefined);
};
