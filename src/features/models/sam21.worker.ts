import { appConfig, getModelManifest } from "../../config/appConfig";
import { loadModelAssetBuffer } from "./modelAssetManager";
import { loadOnnxRuntimeModule } from "./loadOnnxRuntimeModule";
type Backend = "webgpu" | "wasm";
type OrtTensor = { data: Float32Array | BigInt64Array; dims: number[] };
type OrtSession = {
  inputNames: string[];
  outputNames: string[];
  run(feeds: Record<string, OrtTensor>): Promise<Record<string, OrtTensor>>;
  release(): Promise<void>;
};
type OrtModule = {
  env: {
    wasm: { wasmPaths: string; numThreads: number };
    debug?: boolean;
    logLevel?: "verbose" | "info" | "warning" | "error" | "fatal";
  };
  Tensor: new (type: string, data: Float32Array | BigInt64Array, dims: number[]) => OrtTensor;
  InferenceSession: {
    create(model: ArrayBuffer, options: { executionProviders: Backend[]; graphOptimizationLevel?: string; logSeverityLevel?: number }): Promise<OrtSession>;
  };
};
type PromptPoint = { x: number; y: number; label: 0 | 1 };
type PromptBox = { x1: number; y1: number; x2: number; y2: number };
type WorkerMessage =
  | { id: number; type: "init" }
  | { id: number; type: "encode"; bitmap: ImageBitmap }
  | { id: number; type: "decode"; points: PromptPoint[]; box: PromptBox | null; width: number; height: number }
  | { id: number; type: "select-candidate"; candidateIndex: number }
  | { id: number; type: "reset-mask-input" }
  | { id: number; type: "dispose" };

const ORT_BASE = appConfig.onnxRuntime.baseUrl;
type SamModelAssets = { webgpu: string[]; wasmEncoderParts: string[]; wasmDecoder: string };
async function loadModelAssets(): Promise<SamModelAssets> {
  const manifest = await getModelManifest();
  const assets = manifest.models["sam2.1-tiny"]?.assets;
  if (!assets?.webgpu?.length || assets.webgpu.length !== 2 || !assets.wasmEncoderParts?.length || !assets.wasmDecoder) {
    throw new Error("The SAM 2.1 Tiny model manifest is incomplete.");
  }
  return assets as SamModelAssets;
}
const MODEL_INPUT_SIZE = 1024;
const MASK_SIZE = 256;

let ort: OrtModule | null = null;
let encoderSession: OrtSession | null = null;
let decoderSession: OrtSession | null = null;
let embeddings: Record<string, OrtTensor> | null = null;
let candidateMaskLogits: Float32Array[] = [];
let selectedCandidateIndex = 0;
let selectedMaskLogits: Float32Array | null = null;
let busy = Promise.resolve();

const workerScope = self as unknown as { postMessage(message: unknown, transfer?: Transferable[]): void; onmessage: ((event: MessageEvent<WorkerMessage>) => void) | null };

function reply(id: number, type: string, payload: Record<string, unknown> = {}, transfer: Transferable[] = []) {
  workerScope.postMessage({ id, type, ...payload }, transfer);
}

function getRuntimeDiagnostics(runtime?: OrtModule) {
  return {
    runtimeVersion: appConfig.onnxRuntime.version,
    runtimeBaseUrl: ORT_BASE,
    resolvedWasmPaths: runtime?.env.wasm.wasmPaths ?? null,
    numThreads: runtime?.env.wasm.numThreads ?? null,
    crossOriginIsolated: self.crossOriginIsolated,
    sharedArrayBufferAvailable: typeof SharedArrayBuffer !== "undefined",
    webAssemblyAvailable: typeof WebAssembly !== "undefined",
    webGpuAvailable: typeof navigator !== "undefined" && "gpu" in navigator,
    hardwareConcurrency: navigator.hardwareConcurrency ?? null,
    debug: runtime?.env.debug ?? null,
    logLevel: runtime?.env.logLevel ?? null,
  };
}

function serializeError(error: unknown, depth = 0): Record<string, unknown> {
  if (depth > 5) return { message: "[cause depth limit reached]" };
  if (!(error instanceof Error)) return { value: String(error) };
  const candidate = error as Error & { cause?: unknown; backendAttempts?: unknown };
  return {
    name: error.name,
    message: error.message,
    stack: error.stack ?? null,
    ...(candidate.cause !== undefined ? { cause: serializeError(candidate.cause, depth + 1) } : {}),
    ...(candidate.backendAttempts !== undefined ? { backendAttempts: candidate.backendAttempts } : {}),
  };
}

async function loadOrt(): Promise<OrtModule> {
  if (ort) return ort;
  const loaded = await loadOnnxRuntimeModule<OrtModule>(ORT_BASE);
  loaded.env.wasm.wasmPaths = new URL(ORT_BASE, self.location.origin).toString();
  // Keep WASM single-threaded unless the page is cross-origin isolated.
  loaded.env.wasm.numThreads = self.crossOriginIsolated
    ? Math.max(1, Math.min(4, navigator.hardwareConcurrency || 2))
    : 1;
  // Verbose diagnostics are intentionally enabled while investigating backend
  // initialization. This exposes the first initWasm failure, not just later retries.
  loaded.env.debug = true;
  loaded.env.logLevel = "verbose";
  ort = loaded;
  reply(0, "diagnostic", {
    event: "onnx-runtime-config",
    details: getRuntimeDiagnostics(loaded),
  });
  return loaded;
}

function reportAssetProgress(id: number, progress: number | null, stage: string) {
  reply(id, "progress", {
    bytes: progress === null ? 0 : progress,
    totalBytes: 100,
    message: progress === null ? `Loading ${stage}…` : `Loading ${stage} · ${Math.round(progress)}%`,
  });
}

function assetCallbacks(id: number, asset: string, stage: string, onProgress?: (progress: number | null) => void) {
  return {
    onProgress: (progress: number | null) => {
      reportAssetProgress(id, progress, stage);
      onProgress?.(progress);
    },
    onDiagnostic: (event: string, details: Record<string, unknown>) => {
      reply(id, "diagnostic", { event, details: { modelId: "sam2.1-tiny", asset, ...details } });
    },
  };
}

async function loadAsset(id: number, filename: string, stage: string): Promise<ArrayBuffer> {
  const buffer = await loadModelAssetBuffer("sam2.1-tiny", filename, assetCallbacks(id, filename, stage));
  reportAssetProgress(id, 100, stage);
  return buffer;
}

async function fetchChunkedModel(parts: readonly string[], id: number): Promise<ArrayBuffer> {
  const progress = new Array<number>(parts.length).fill(0);
  const buffers = await Promise.all(parts.map((filename, index) =>
    loadModelAssetBuffer("sam2.1-tiny", filename, assetCallbacks(id, filename, "image encoder", value => {
      progress[index] = value ?? progress[index];
      reportAssetProgress(id, progress.reduce((sum, item) => sum + item, 0) / parts.length, "image encoder");
    })),
  ));
  progress.fill(100);
  reportAssetProgress(id, 100, "image encoder");
  const received = buffers.reduce((sum, buffer) => sum + buffer.byteLength, 0);
  if (received <= 100_000_000) {
    throw new Error(`The chunked SAM encoder is incomplete (${received} bytes).`);
  }
  const combined = await new Blob(buffers, { type: "application/octet-stream" }).arrayBuffer();
  return combined;
}

async function createSessions(id: number, selectedBackend: Backend, assets: SamModelAssets) {
  const runtime = await loadOrt();
  const encoderBuffer = selectedBackend === "wasm"
    ? await fetchChunkedModel(assets.wasmEncoderParts, id)
    : await loadAsset(id, assets.webgpu[0], "image encoder");
  const decoderFilename = selectedBackend === "wasm" ? assets.wasmDecoder : assets.webgpu[1];
  const decoderBuffer = await loadAsset(id, decoderFilename, "prompt encoder and mask decoder");
  // WebGPU sessions must be created sequentially to avoid provider initialization races.
  // Keep expected provider-partitioning and constant-folding diagnostics out of the
  // browser console; real session/inference failures still reject and reach the UI.
  const sessionOptions = { executionProviders: [selectedBackend], logSeverityLevel: 3 };
  const sessionStarted = performance.now();
  const nextEncoder = await runtime.InferenceSession.create(encoderBuffer, sessionOptions);
  try {
    const nextDecoder = await runtime.InferenceSession.create(decoderBuffer, sessionOptions);
    encoderSession = nextEncoder;
    decoderSession = nextDecoder;
    reply(id, "diagnostic", { event: "session-ready", details: { modelId: "sam2.1-tiny", backend: selectedBackend, sessionCreationMs: Number((performance.now() - sessionStarted).toFixed(1)) } });
  } catch (error) {
    await nextEncoder.release();
    throw error;
  }
}

async function initialize(id: number) {
  await releaseSessions();
  const gpuAvailable = typeof navigator !== "undefined" && "gpu" in navigator;
  const assets = await loadModelAssets();
  const attempts: Backend[] = gpuAvailable ? ["webgpu", "wasm"] : ["wasm"];
  let lastError: unknown;
  const backendAttempts: Array<Record<string, unknown>> = [];
  for (const candidate of attempts) {
    try {
      reply(id, "progress", { bytes: 0, totalBytes: 1, message: `Preparing ONNX Runtime Web · ${candidate.toUpperCase()}` });
      await createSessions(id, candidate, assets);
      reply(id, "ready", { backend: candidate });
      return;
    } catch (error) {
      lastError = error;
      backendAttempts.push({
        backend: candidate,
        error: serializeError(error),
        runtime: getRuntimeDiagnostics(ort ?? undefined),
      });
      reply(id, "diagnostic", {
        event: "backend-initialization-failed",
        details: backendAttempts[backendAttempts.length - 1],
      });
      await releaseSessions();
      if (candidate === "webgpu") {
        reply(id, "progress", { bytes: 0, totalBytes: 1, message: "WebGPU initialization failed; trying the WASM fallback…" });
      }
    }
  }
  const failure = new Error(
    `Could not initialize SAM 2.1 Tiny in this browser. ${lastError instanceof Error ? lastError.message : String(lastError)}`,
  ) as Error & { cause?: unknown; backendAttempts?: unknown };
  failure.cause = lastError;
  failure.backendAttempts = backendAttempts;
  throw failure;
}

function preprocess(bitmap: ImageBitmap) {
  const scale = MODEL_INPUT_SIZE / Math.max(bitmap.width, bitmap.height);
  const width = Math.round(bitmap.width * scale);
  const height = Math.round(bitmap.height * scale);
  const canvas = new OffscreenCanvas(MODEL_INPUT_SIZE, MODEL_INPUT_SIZE);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Could not create an offscreen canvas for image preprocessing.");
  context.drawImage(bitmap, 0, 0, width, height);
  const pixels = context.getImageData(0, 0, MODEL_INPUT_SIZE, MODEL_INPUT_SIZE).data;
  const means = [0.485, 0.456, 0.406];
  const stds = [0.229, 0.224, 0.225];
  const plane = MODEL_INPUT_SIZE * MODEL_INPUT_SIZE;
  const tensor = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i += 1) {
    for (let channel = 0; channel < 3; channel += 1) {
      const value = pixels[i * 4 + channel] / 255;
      tensor[channel * plane + i] = (value - means[channel]) / stds[channel];
    }
  }
  return { tensor, scale };
}

async function encode(id: number, bitmap: ImageBitmap) {
  if (!encoderSession || !ort) throw new Error("Load the model before encoding an image.");
  candidateMaskLogits = [];
  selectedCandidateIndex = 0;
  selectedMaskLogits = null;
  const started = performance.now();
  const { tensor } = preprocess(bitmap);
  const inputName = encoderSession.inputNames[0];
  const output = await encoderSession.run({
    [inputName]: new ort.Tensor("float32", tensor, [1, 3, MODEL_INPUT_SIZE, MODEL_INPUT_SIZE]),
  });
  const outputNames = Object.keys(output);
  if (!outputNames.length) throw new Error("The SAM image encoder returned no embeddings.");
  for (const name of outputNames) {
    const tensorOutput = output[name];
    if (!tensorOutput?.data?.length || !tensorOutput.dims?.length) {
      throw new Error(`The SAM image encoder returned an invalid embedding: ${name}.`);
    }
  }
  embeddings = output;
  const encoderMs = performance.now() - started;
  bitmap.close();
  reply(id, "encoded", {
    encoderMs,
    encoderOutputs: outputNames.map(name => `${name} [${output[name].dims.join("×")}]`),
    decoderInputs: decoderSession?.inputNames ?? [],
  });
}

function buildPrompt(points: PromptPoint[], box: PromptBox | null, width: number, height: number) {
  const scale = MODEL_INPUT_SIZE / Math.max(width, height);
  const coords: number[] = [];
  const labels: bigint[] = [];
  for (const point of points) {
    coords.push(point.x * scale, point.y * scale);
    labels.push(BigInt(point.label));
  }
  if (box) {
    coords.push(box.x1 * scale, box.y1 * scale, box.x2 * scale, box.y2 * scale);
    labels.push(2n, 3n);
  }
  if (!coords.length) throw new Error("Add at least one point or draw a box first.");
  return { coords: new Float32Array(coords), labels: new BigInt64Array(labels), count: labels.length };
}

function sampleBilinear(data: Float32Array, offset: number, width: number, height: number, x: number, y: number) {
  const x0 = Math.max(0, Math.min(Math.floor(x), width - 1));
  const y0 = Math.max(0, Math.min(Math.floor(y), height - 1));
  const x1 = Math.min(x0 + 1, width - 1);
  const y1 = Math.min(y0 + 1, height - 1);
  const fx = Math.max(0, Math.min(1, x - x0));
  const fy = Math.max(0, Math.min(1, y - y0));
  const a = data[offset + y0 * width + x0] * (1 - fx) + data[offset + y0 * width + x1] * fx;
  const b = data[offset + y1 * width + x0] * (1 - fx) + data[offset + y1 * width + x1] * fx;
  return a * (1 - fy) + b * fy;
}

async function decode(id: number, points: PromptPoint[], box: PromptBox | null, width: number, height: number) {
  if (!decoderSession || !ort || !embeddings) throw new Error("Encode an image before adding prompts.");
  const started = performance.now();
  const prompt = buildPrompt(points, box, width, height);
  const maskInput = selectedMaskLogits;
  const feeds: Record<string, OrtTensor> = {};
  const missingEmbeddings: string[] = [];
  for (const name of decoderSession.inputNames) {
    if (name in embeddings) feeds[name] = embeddings[name];
    else if (name === "input_points") feeds[name] = new ort.Tensor("float32", prompt.coords, [1, 1, prompt.count, 2]);
    else if (name === "input_labels") feeds[name] = new ort.Tensor("int64", prompt.labels, [1, 1, prompt.count]);
    else if (name === "input_masks") feeds[name] = new ort.Tensor("float32", maskInput ?? new Float32Array(MASK_SIZE * MASK_SIZE), [1, 1, MASK_SIZE, MASK_SIZE]);
    else if (name === "has_mask_input") feeds[name] = new ort.Tensor("float32", new Float32Array([maskInput ? 1 : 0]), [1]);
    else if (name.startsWith("image_embeddings.")) missingEmbeddings.push(name);
    else throw new Error(`Unsupported SAM 2.1 decoder input: ${name}. Available encoder outputs: ${Object.keys(embeddings).join(", ") || "none"}.`);
  }
  if (missingEmbeddings.length) {
    throw new Error(`The image encoder/decoder contract does not match. Missing embeddings: ${missingEmbeddings.join(", ")}. Encoder outputs: ${Object.keys(embeddings).join(", ")}.`);
  }
  const result = await decoderSession.run(feeds);
  const maskTensor = result.pred_masks;
  const scoreTensor = result.iou_scores;
  if (!maskTensor || !scoreTensor) throw new Error("The SAM decoder returned an unexpected output contract.");
  const logits = maskTensor.data as Float32Array;
  const scores = scoreTensor.data as Float32Array;
  const dims = maskTensor.dims;
  const maskHeight = dims[dims.length - 2];
  const maskWidth = dims[dims.length - 1];
  if (!maskWidth || !maskHeight || logits.length < maskWidth * maskHeight) {
    throw new Error(`The SAM decoder returned an invalid mask tensor: [${dims.join("×")}].`);
  }
  const maskCount = Math.max(1, Math.floor(logits.length / (maskWidth * maskHeight)));
  if (scores.length < maskCount) {
    throw new Error(`The SAM decoder returned ${maskCount} masks but only ${scores.length} quality scores.`);
  }
  let best = 0;
  for (let i = 1; i < maskCount; i += 1) if ((scores[i] ?? 0) > (scores[best] ?? 0)) best = i;
  const nextCandidateMaskLogits = Array.from({ length: maskCount }, (_, index) =>
    logits.slice(index * maskWidth * maskHeight, (index + 1) * maskWidth * maskHeight),
  );
  const scale = MASK_SIZE / Math.max(width, height) * (maskWidth / MASK_SIZE);
  const candidates: Array<{ mask: Uint8Array; score: number; candidateIndex: number; nonZeroPixels: number }> = [];
  for (let candidateIndex = 0; candidateIndex < maskCount; candidateIndex += 1) {
    const output = new Uint8Array(width * height);
    const offset = candidateIndex * maskWidth * maskHeight;
    let nonZeroPixels = 0;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const foreground = sampleBilinear(logits, offset, maskWidth, maskHeight, x * scale, y * scale) > 0;
        if (foreground) { output[y * width + x] = 1; nonZeroPixels += 1; }
      }
    }
    if (nonZeroPixels) candidates.push({ mask: output, score: scores[candidateIndex] ?? 0, candidateIndex, nonZeroPixels });
  }
  const inferenceMs = performance.now() - started;
  if (!candidates.length) {
    throw new Error(`SAM decoder completed but produced no usable masks (output [${dims.join("×")}]). Try a point inside the object or a tighter box.`);
  }
  candidateMaskLogits = nextCandidateMaskLogits;
  selectedCandidateIndex = best;
  selectedMaskLogits = candidateMaskLogits[best] ?? null;
  const selectedCandidate = candidates.find(candidate => candidate.candidateIndex === best);
  reply(id, "mask", {
    masks: candidates.map(({ mask, score, candidateIndex, nonZeroPixels }) => ({ mask, score, candidateIndex, nonZeroPixels })),
    width, height, score: scores[best] ?? 0, inferenceMs,
    nonZeroPixels: selectedCandidate?.nonZeroPixels ?? candidates[0].nonZeroPixels,
    candidateIndex: best, candidateCount: maskCount, selectedCandidateIndex,
    usedMaskInput: Boolean(maskInput),
    decoderInputs: decoderSession.inputNames,
  }, candidates.map(candidate => candidate.mask.buffer));
}

async function releaseSessions() {
  embeddings = null;
  candidateMaskLogits = [];
  selectedCandidateIndex = 0;
  selectedMaskLogits = null;
  const current = [encoderSession, decoderSession];
  encoderSession = null;
  decoderSession = null;
  await Promise.all(current.filter((session): session is OrtSession => session !== null).map((session) => session.release()));
}

workerScope.onmessage = (event: MessageEvent<WorkerMessage>) => {
  const message = event.data;
  const task = busy.then(async () => {
    try {
      if (message.type === "init") await initialize(message.id);
      else if (message.type === "encode") await encode(message.id, message.bitmap);
      else if (message.type === "decode") await decode(message.id, message.points, message.box, message.width, message.height);
      else if (message.type === "select-candidate") {
        const selected = candidateMaskLogits[message.candidateIndex];
        if (selected) {
          selectedCandidateIndex = message.candidateIndex;
          selectedMaskLogits = selected;
          reply(message.id, "diagnostic", { event: "refinement-candidate-selected", details: { candidateIndex: selectedCandidateIndex } });
        }
      } else if (message.type === "reset-mask-input") {
        candidateMaskLogits = [];
        selectedCandidateIndex = 0;
        selectedMaskLogits = null;
        reply(message.id, "diagnostic", { event: "refinement-mask-reset" });
      } else if (message.type === "dispose") {
        await releaseSessions();
        reply(message.id, "disposed");
      }
    } catch (error) {
      const serialized = serializeError(error);
      const diagnostics = getRuntimeDiagnostics(ort ?? undefined);
      // Keep a structured copy in the message because older UI handlers only
      // surface the message field from worker errors.
      const diagnosticMessage = JSON.stringify({
        error: serialized,
        runtime: diagnostics,
      }, null, 2);
      console.error("[MaskForge SAM 2.1 Tiny worker] operation failed", {
        stage: message.type,
        error: serialized,
        runtime: diagnostics,
      });
      reply(message.id, "error", {
        message: diagnosticMessage,
        details: { error: serialized, runtime: diagnostics },
        stage: message.type,
      });
    }
  });
  busy = task.then(() => undefined, () => undefined);
};
