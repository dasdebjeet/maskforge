import { getModelManifest } from "../../config/appConfig";
import { getOriginalImage, savePredictionCandidate } from "../../storage/database";
import type { ImportedImage } from "../datasets/types";
import type { ModelPrompt, ModelRuntime, PredictionCandidate } from "./modelTypes";
import { loadModelAssetBuffer } from "./modelAssetManager";

export type BatchYoloModelId = "yolo26n-seg" | "yolo11n-seg" | "yoloe-26n-seg";
export type BatchInferencePhase = "loading" | "initializing" | "predicting" | "saving" | "complete" | "cancelled";

export type BatchInferenceProgress = {
  phase: BatchInferencePhase;
  completed: number;
  total: number;
  currentImage?: string;
  modelProgress?: number | null;
  savedCandidates: number;
  detections: number;
  failedImages: number;
  message: string;
};

export type BatchInferenceResult = {
  runId: string;
  modelId: BatchYoloModelId;
  completed: number;
  savedCandidates: number;
  detections: number;
  failedImages: Array<{ imageId: string; imageName: string; message: string }>;
  diagnostics: Array<{ imageId: string; imageName: string; outputContract: string; rawRows: number; aboveThreshold: number; validBoxes: number; emptyMasks: number; maxScore: number | null }>;
  cancelled: boolean;
  backend: "webgpu" | "wasm";
  modelVersion: string;
};

type WorkerCandidate = {
  query: number;
  classIndex: number;
  score: number;
  box: { x: number; y: number; width: number; height: number };
  mask: Uint8Array;
  qualityWarnings?: string[];
};
type WorkerReply = {
  id: number;
  type: string;
  backend?: "webgpu" | "wasm";
  inputWidth?: number;
  inputHeight?: number;
  candidates?: WorkerCandidate[];
  message?: string;
  diagnostics?: { outputContract?: string; rawRows?: number; aboveThreshold?: number; validBoxes?: number; emptyMasks?: number; maxScore?: number | null };
};
type PendingRequest = {
  resolve: (reply: WorkerReply) => void;
  reject: (error: Error) => void;
  timeout: number;
};

const COCO_CLASSES = [
  "Person", "Bicycle", "Car", "Motorcycle", "Airplane", "Bus", "Train", "Truck", "Boat", "Traffic light",
  "Fire hydrant", "Stop sign", "Parking meter", "Bench", "Bird", "Cat", "Dog", "Horse", "Sheep", "Cow",
  "Elephant", "Bear", "Zebra", "Giraffe", "Backpack", "Umbrella", "Handbag", "Tie", "Suitcase", "Frisbee",
  "Skis", "Snowboard", "Sports ball", "Kite", "Baseball bat", "Baseball glove", "Skateboard", "Surfboard",
  "Tennis racket", "Bottle", "Wine glass", "Cup", "Fork", "Knife", "Spoon", "Bowl", "Banana", "Apple",
  "Sandwich", "Orange", "Broccoli", "Carrot", "Hot dog", "Pizza", "Donut", "Cake", "Chair", "Couch",
  "Potted plant", "Bed", "Dining table", "Toilet", "TV", "Laptop", "Mouse", "Remote", "Keyboard",
  "Cell phone", "Microwave", "Oven", "Toaster", "Sink", "Refrigerator", "Book", "Clock", "Vase",
  "Scissors", "Teddy bear", "Hair drier", "Toothbrush",
] as const;

function createAbortError() {
  return new DOMException("Batch inference was cancelled.", "AbortError");
}
function throwIfAborted(signal: AbortSignal) {
  if (signal.aborted) throw createAbortError();
}
function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(createAbortError()); return; }
    const onAbort = () => {
      signal.removeEventListener("abort", onAbort);
      reject(createAbortError());
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(value => {
      signal.removeEventListener("abort", onAbort);
      resolve(value);
    }, error => {
      signal.removeEventListener("abort", onAbort);
      reject(error);
    });
  });
}
function classNameFor(modelId: BatchYoloModelId, classIndex: number, classNames: string[]) {
  return modelId === "yoloe-26n-seg"
    ? classNames[classIndex] ?? `Prompt ${classIndex}`
    : COCO_CLASSES[classIndex] ?? `Unknown class ${classIndex}`;
}

/**
 * Runs the YOLO segmentation worker sequentially over one explicit dataset split.
 * Training runs create review candidates; validation/test runs are evaluation-only
 * candidates and are never exposed in the Training review queue.
 */
export async function runYoloBatchInference(options: {
  modelId: BatchYoloModelId;
  datasetId: string;
  projectId: string;
  images: ImportedImage[];
  split?: "train" | "validation" | "test";
  confidenceThreshold: number;
  classPrompts?: string;
  signal: AbortSignal;
  onProgress?: (progress: BatchInferenceProgress) => void;
}): Promise<BatchInferenceResult> {
  const split = options.split ?? "train";
  const { modelId, datasetId, projectId, images, confidenceThreshold, signal, onProgress } = options;
  if (!images.length) throw new Error(`Select at least one ${split}-split image.`);
  if (!Number.isFinite(confidenceThreshold) || confidenceThreshold < 0.05 || confidenceThreshold > 0.95) {
    throw new Error("Confidence threshold must be between 0.05 and 0.95.");
  }
  if (images.some(image => image.splitByDataset?.[datasetId] !== split)) {
    throw new Error(`Evaluation can only process images assigned to this dataset's ${split} split.`);
  }

  const runId = crypto.randomUUID();
  const failedImages: BatchInferenceResult["failedImages"] = [];
  const diagnostics: BatchInferenceResult["diagnostics"] = [];
  let savedCandidates = 0;
  let detections = 0;
  let completed = 0;
  let backend: "webgpu" | "wasm" = "wasm";
  let modelVersion = "unknown";
  let worker: Worker | null = null;
  let requestId = 0;
  const pending = new Map<number, PendingRequest>();

  const progress = (phase: BatchInferencePhase, message: string, currentImage?: string, modelProgress?: number | null) => {
    onProgress?.({ phase, completed, total: images.length, currentImage, modelProgress, savedCandidates, detections, failedImages: failedImages.length, message });
  };
  const rejectPending = (reason: Error) => {
    pending.forEach(item => { window.clearTimeout(item.timeout); item.reject(reason); });
    pending.clear();
  };
  const terminateWorker = (reason?: Error) => {
    if (!worker) return;
    worker.terminate();
    worker = null;
    rejectPending(reason ?? new Error("Batch inference worker was closed."));
  };
  const handleAbort = () => terminateWorker(createAbortError());

  const send = (type: string, payload: Record<string, unknown>, transfer: Transferable[] = []) => {
    if (!worker) return Promise.reject(new Error("Batch inference worker is unavailable."));
    throwIfAborted(signal);
    const id = ++requestId;
    return new Promise<WorkerReply>((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        terminateWorker(new Error("The model worker timed out. Try a smaller batch or a lower-resolution image."));
      }, 180000);
      pending.set(id, { resolve, reject, timeout });
      try {
        worker?.postMessage({ id, type, ...payload }, transfer);
      } catch (error) {
        window.clearTimeout(timeout);
        pending.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  };

  signal.addEventListener("abort", handleAbort, { once: true });
  try {
    progress("loading", "Reading the model manifest and checking model assets…");
    throwIfAborted(signal);
    const manifest = await abortable(getModelManifest(), signal);
    const model = manifest.models[modelId];
    const asset = model?.assets.default;
    if (!model || !asset || model.source !== "github-release" || model.runtime !== "onnx") {
      throw new Error(`The ${modelId} model manifest entry is missing or incompatible.`);
    }
    modelVersion = model.version;
    let classNames: string[] = [];
    let classIndices: number[] | undefined;
    const prompts = (options.classPrompts ?? "").split(",").map(value => value.trim()).filter(Boolean);
    if (modelId === "yoloe-26n-seg") {
      const profileAsset = model.assets.profile;
      if (!profileAsset) throw new Error("The YOLOE model manifest is missing its static prompt profile.");
      const profileBuffer = await abortable(loadModelAssetBuffer(modelId, profileAsset), signal);
      const profile = JSON.parse(new TextDecoder().decode(profileBuffer)) as { model?: string; prompts?: string[]; promptMode?: string };
      if (profile.model !== "yoloe-26n-seg" || profile.promptMode !== "text-embeddings-baked-at-export"
        || !Array.isArray(profile.prompts) || profile.prompts.length < 1 || profile.prompts.length > 80
        || profile.prompts.some(value => typeof value !== "string" || !value.trim())) {
        throw new Error("The hosted YOLOE prompt profile is invalid or incompatible.");
      }
      classNames = profile.prompts;
      if (prompts.length) {
        classIndices = Array.from(new Set(prompts.map(prompt =>
          classNames.findIndex(name => name.trim().toLocaleLowerCase() === prompt.toLocaleLowerCase()),
        ).filter(index => index >= 0)));
        if (!classIndices.length) throw new Error("None of the YOLOE prompts match the model's supported class profile.");
      }
    }

    progress("loading", "Downloading or restoring model weights…", undefined, 0);
    const buffer = await abortable(loadModelAssetBuffer(modelId, asset, {
      onProgress: value => {
        if (!signal.aborted) progress("loading", value === null ? "Loading model weights…" : "Loading model weights · " + value + "%", undefined, value);
      },
    }), signal);
    throwIfAborted(signal);
    if (!buffer.byteLength) throw new Error("The hosted model file is empty.");

    progress("initializing", "Starting the browser inference worker…");
    worker = new Worker(new URL("./yolo.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (event: MessageEvent<WorkerReply>) => {
      const reply = event.data;
      if (reply.type === "fallback") {
        progress("initializing", reply.message ?? "Switching to the WASM fallback…");
        return;
      }
      const item = pending.get(reply.id);
      if (!item) return;
      pending.delete(reply.id);
      window.clearTimeout(item.timeout);
      if (reply.type === "error") item.reject(new Error(reply.message || "YOLO worker failed."));
      else item.resolve(reply);
    };
    worker.onerror = event => {
      const error = new Error(event.message || "YOLO inference worker stopped unexpectedly.");
      terminateWorker(error);
    };

    const ready = await send("init", { model: buffer, classNames }, [buffer]);
    throwIfAborted(signal);
    if (ready.type !== "ready") throw new Error(ready.message || "The model did not initialize.");
    backend = ready.backend ?? "wasm";

    for (const image of images) {
      throwIfAborted(signal);
      progress("predicting", `Running segmentation on ${image.name}…`, image.name);
      try {
        const original = await getOriginalImage(image.id);
        if (!original) throw new Error("The original image is missing from local storage.");
        const bitmap = await createImageBitmap(original);
        const started = performance.now();
        const reply = await send("predict", { bitmap, threshold: confidenceThreshold, classIndices }, [bitmap]);
        if (reply.type !== "predictions" || !reply.candidates) throw new Error(reply.message || "The model returned no prediction payload.");
        const elapsedMs = Number((performance.now() - started).toFixed(1));
        diagnostics.push({
          imageId: image.id,
          imageName: image.name,
          outputContract: reply.diagnostics?.outputContract ?? "unknown",
          rawRows: reply.diagnostics?.rawRows ?? 0,
          aboveThreshold: reply.diagnostics?.aboveThreshold ?? reply.candidates.length,
          validBoxes: reply.diagnostics?.validBoxes ?? reply.candidates.length,
          emptyMasks: reply.diagnostics?.emptyMasks ?? 0,
          maxScore: reply.diagnostics?.maxScore ?? null,
        });
        const runtime: ModelRuntime = backend === "webgpu" ? "browser-webgpu" : "browser-wasm";
        const candidateModelId = modelId === "yoloe-26n-seg" ? "yoloe-26n-seg-local"
          : modelId === "yolo11n-seg" ? "yolo11n-seg-local" : "yolo-seg-local";
        const modelLabel = modelId === "yoloe-26n-seg" ? "YOLOE-26n-seg"
          : modelId === "yolo11n-seg" ? "YOLO11n-seg" : "YOLO26n-seg";
        const candidatePrompts: ModelPrompt[] = modelId === "yoloe-26n-seg" && prompts.length
          ? [{ type: "text", text: prompts.join(", ") }] : [];
        for (const result of reply.candidates) {
          const candidate: PredictionCandidate = {
            id: crypto.randomUUID(),
            projectId,
            imageId: image.id,
            modelId: candidateModelId,
            modelName: `Ultralytics ${modelLabel} (local ONNX)`,
            modelVersion: `${modelVersion}-nms-free`,
            runtime,
            ...(candidatePrompts.length ? { prompts: candidatePrompts } : {}),
            prediction: {
              id: crypto.randomUUID(),
              task: "instance-segmentation",
              mask: { width: image.width, height: image.height, data: result.mask },
              box: result.box,
              classId: String(result.classIndex),
              className: classNameFor(modelId, result.classIndex, classNames),
              score: result.score,
              metadata: {
                batchRunId: runId,
                datasetId,
                split,
                confidenceThreshold,
                query: result.query,
                backend,
                inference: "onnx-runtime-web",
                outputContract: modelId === "yoloe-26n-seg" ? "yoloe-raw" : modelId === "yolo11n-seg" ? "yolo11-raw" : "yolo26-nms-free",
                inferenceMs: elapsedMs,
                qualityWarnings: (result.qualityWarnings ?? []).join("|"),
              },
            },
            status: "pending",
            createdAt: Date.now(),
          };
          await savePredictionCandidate(candidate);
          savedCandidates += 1;
          detections += 1;
        }
      } catch (error) {
        if (signal.aborted) throw createAbortError();
        failedImages.push({
          imageId: image.id,
          imageName: image.name,
          message: error instanceof Error ? error.message : String(error),
        });
      }
      completed += 1;
      progress("saving", `Saved predictions for ${image.name}.`, image.name);
    }

    const completionMessage = savedCandidates > 0
      ? `Batch inference finished. ${savedCandidates} prediction candidates are pending human review.`
      : "Batch inference finished, but no prediction candidates were produced. Check the per-image diagnostics below.";
    progress("complete", completionMessage);
    return { runId, modelId, completed, savedCandidates, detections, failedImages, diagnostics, cancelled: false, backend, modelVersion };
  } catch (error) {
    if (signal.aborted || (error instanceof DOMException && error.name === "AbortError")) {
      progress("cancelled", "Batch inference cancelled. Predictions saved before cancellation remain available for review.");
      return { runId, modelId, completed, savedCandidates, detections, failedImages, diagnostics, cancelled: true, backend, modelVersion };
    }
    throw error;
  } finally {
    signal.removeEventListener("abort", handleAbort);
    if (worker) {
      try { await send("dispose", {}); } catch { /* Termination is the final cleanup fallback. */ }
      terminateWorker();
    }
  }
}
