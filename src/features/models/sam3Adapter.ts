import type { Sam21WorkerReply } from "./sam21Adapter";
export type Sam3Candidate = {
  mask: Uint8Array;
  score: number;
  box: { x: number; y: number; width: number; height: number } | null;
};
export type Sam3WorkerReply = Sam21WorkerReply & {
  candidates?: Sam3Candidate[];
  prompt?: string;
  cached?: boolean;
};
type Listener = (reply: Sam3WorkerReply) => void;
let sharedWorker: Worker | null = null;
let nextId = 0;
const listeners = new Set<Listener>();
function getWorker() {
  if (sharedWorker) return sharedWorker;
  sharedWorker = new Worker(new URL("./sam3.worker.ts", import.meta.url), { type: "module" });
  sharedWorker.onmessage = (event: MessageEvent<Sam3WorkerReply>) => {
    for (const listener of listeners) listener(event.data);
  };
  sharedWorker.onerror = event => {
    for (const listener of listeners) listener({ id: -1, type: "error", stage: "worker", message: event.message || "The SAM 3 worker stopped unexpectedly." });
  };
  return sharedWorker;
}
export type Sam3Adapter = {
  initialize(): void;
  encode(bitmap: ImageBitmap): void;
  segment(prompt: string, width: number, height: number): void;
  dispose(): void;
};
/** One worker owns the three large GPU sessions for the lifetime of the page.
 * UI adapters subscribe/unsubscribe without tearing down sessions, so switching
 * images or closing the toolkit does not force another multi-minute initialization.
 */
export function createSam3Adapter(onMessage: Listener): Sam3Adapter {
  const worker = getWorker();
  let disposed = false;
  listeners.add(onMessage);
  const post = (type: string, payload: Record<string, unknown> = {}, transfer: Transferable[] = []) => {
    if (!disposed) worker.postMessage({ id: ++nextId, type, ...payload }, transfer);
  };
  return {
    initialize: () => post("init"),
    encode: bitmap => post("encode", { bitmap }, [bitmap]),
    segment: (prompt, width, height) => post("segment", { prompt, width, height }),
    dispose: () => { if (disposed) return; disposed = true; listeners.delete(onMessage); },
  };
}
