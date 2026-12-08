/**
 * Worker-backed interactive inference contract.
 *
 * This intentionally stays separate from the batch ModelAdapter contract:
 * promptable models keep image embeddings in their worker and accept prompts
 * incrementally instead of receiving a complete image tensor per prediction.
 */
export type InteractivePointPrompt = { x: number; y: number; label: 0 | 1 };
export type InteractiveBoxPrompt = { x1: number; y1: number; x2: number; y2: number };

export type Sam21WorkerReply = {
  id: number;
  type: string;
  message?: string;
  stage?: string;
  backend?: "webgpu" | "wasm";
  encoderMs?: number;
  inferenceMs?: number;
  mask?: Uint8Array;
  masks?: Array<{ mask: Uint8Array; score: number; candidateIndex: number; nonZeroPixels: number }>;
  selectedCandidateIndex?: number;
  usedMaskInput?: boolean;
  width?: number;
  height?: number;
  score?: number;
  bytes?: number;
  totalBytes?: number;
  nonZeroPixels?: number;
  candidateIndex?: number;
  candidateCount?: number;
  encoderOutputs?: string[];
  decoderInputs?: string[];
  event?: string;
  details?: Record<string, unknown>;
};

export type InteractiveSegmentationAdapter = {
  readonly id: string;
  readonly name: string;
  initialize: () => void;
  encode: (bitmap: ImageBitmap) => void;
  decode: (points: InteractivePointPrompt[], box: InteractiveBoxPrompt | null, width: number, height: number) => void;
  selectCandidate: (candidateIndex: number) => void;
  resetMaskInput: () => void;
  dispose: () => Promise<void>;
};

type Sam21AdapterOptions = {
  onMessage: (reply: Sam21WorkerReply) => void;
  onError: (message: string) => void;
};

export function createSam21Adapter({ onMessage, onError }: Sam21AdapterOptions): InteractiveSegmentationAdapter {
  const worker = new Worker(new URL("./sam21.worker.ts", import.meta.url), { type: "module" });
  let requestId = 0;
  let disposed = false;
  let disposePromise: Promise<void> | null = null;

  worker.onmessage = (event: MessageEvent<Sam21WorkerReply>) => {
    if (!disposed) onMessage(event.data);
  };
  worker.onerror = event => {
    if (!disposed) onError(event.message || "The SAM 2.1 worker stopped unexpectedly.");
  };

  const post = (type: string, payload: Record<string, unknown> = {}, transfer: Transferable[] = []) => {
    if (disposed) return;
    worker.postMessage({ id: ++requestId, type, ...payload }, transfer);
  };

  return {
    id: "sam2.1-hiera-tiny-onnx",
    name: "SAM 2.1 Tiny",
    initialize: () => post("init"),
    encode: bitmap => post("encode", { bitmap }, [bitmap]),
    decode: (points, box, width, height) => post("decode", { points, box, width, height }),
    selectCandidate: candidateIndex => post("select-candidate", { candidateIndex }),
    resetMaskInput: () => post("reset-mask-input"),
    dispose: () => {
      if (disposed) return Promise.resolve();
      if (disposePromise) return disposePromise;
      disposePromise = new Promise<void>(resolve => {
        const disposeId = ++requestId;
        const finish = () => {
          if (disposed) return;
          disposed = true;
          window.clearTimeout(timeout);
          worker.removeEventListener("message", onDisposed);
          worker.terminate();
          resolve();
        };
        const onDisposed = (event: MessageEvent<Sam21WorkerReply>) => {
          if (event.data.id === disposeId && event.data.type === "disposed") finish();
        };
        const timeout = window.setTimeout(finish, 5000);
        worker.addEventListener("message", onDisposed);
        worker.postMessage({ id: disposeId, type: "dispose" });
      });
      return disposePromise;
    },
  };
}


/** Capabilities are the source of truth for which prompt controls the UI exposes. */
export type InteractiveModelDescriptor = {
  id: string;
  name: string;
  version: string;
  description: string;
  capabilities: {
    positivePoint: boolean;
    negativePoint: boolean;
    boundingBox: boolean;
    textPrompt: boolean;
  };
};

export type InteractiveModelProvider = {
  descriptor: InteractiveModelDescriptor;
  createAdapter: typeof createSam21Adapter;
};

export const sam21InteractiveProvider: InteractiveModelProvider = {
  descriptor: {
    id: "sam2.1-hiera-tiny-onnx",
    name: "SAM 2.1 Tiny",
    version: "evo-sam2.1-onnx:b3234dc",
    description: "Interactive promptable segmentation with foreground/background points and bounding boxes.",
    capabilities: { positivePoint: true, negativePoint: true, boundingBox: true, textPrompt: false },
  },
  createAdapter: createSam21Adapter,
};
