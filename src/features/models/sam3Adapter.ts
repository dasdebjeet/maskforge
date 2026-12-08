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
  progress?: number;
};
type Listener = (reply: Sam3WorkerReply) => void;
let sharedWorker: Worker | null = null;
let nextId = 0;
const pendingListeners = new Map<number, Listener>();
function getWorker() {
  if (sharedWorker) return sharedWorker;
  sharedWorker = new Worker(new URL("./sam3.worker.ts", import.meta.url), { type: "module" });
  sharedWorker.onmessage = (event: MessageEvent<Sam3WorkerReply>) => {
    const reply = event.data;
    const listener = pendingListeners.get(reply.id);
    if (!listener) return;
    listener(reply);
    if (["ready", "encoded", "candidates", "error", "disposed"].includes(reply.type)) pendingListeners.delete(reply.id);
  };
  sharedWorker.onerror = event => {
    const active = new Set(pendingListeners.values());
    pendingListeners.clear();
    for (const listener of active) listener({ id: -1, type: "error", stage: "worker", message: event.message || "The SAM 3 worker stopped unexpectedly." });
  };
  return sharedWorker;
}
export async function releaseSam3Model(): Promise<void> {
  const worker = sharedWorker;
  if (!worker) return;
  const id = ++nextId;
  await new Promise<void>(resolve => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      pendingListeners.delete(id);
      if (sharedWorker === worker) {
        worker.terminate();
        sharedWorker = null;
        pendingListeners.clear();
      }
      resolve();
    };
    const timeout = window.setTimeout(finish, 8000);
    pendingListeners.set(id, reply => {
      if (reply.type === "disposed" || reply.type === "error") finish();
    });
    worker.postMessage({ id, type: "dispose" });
  });
}
export type Sam3Adapter = {
  initialize(): void;
  encode(bitmap: ImageBitmap): void;
  segment(prompt: string, width: number, height: number): void;
  dispose(): void;
};
/** One worker owns the three large GPU sessions for the lifetime of the page.
 * UI adapters unsubscribe without tearing down sessions, so switching images or
 * closing the toolkit does not force another multi-minute initialization.
 */
export function createSam3Adapter(onMessage: Listener): Sam3Adapter {
  const worker = getWorker();
  let disposed = false;
  const requestIds = new Set<number>();
  const post = (type: string, payload: Record<string, unknown> = {}, transfer: Transferable[] = []) => {
    if (disposed) return;
    const id = ++nextId;
    requestIds.add(id);
    pendingListeners.set(id, reply => {
      onMessage(reply);
      if (["ready", "encoded", "candidates", "error", "disposed"].includes(reply.type)) requestIds.delete(id);
    });
    worker.postMessage({ id, type, ...payload }, transfer);
  };
  return {
    initialize: () => post("init"),
    encode: bitmap => post("encode", { bitmap }, [bitmap]),
    segment: (prompt, width, height) => post("segment", { prompt, width, height }),
    dispose: () => {
      if (disposed) return;
      disposed = true;
      for (const id of requestIds) pendingListeners.delete(id);
      requestIds.clear();
    },
  };
}
