import { useEffect, useMemo, useState } from "react";
import { Activity, ChevronUp, Cpu, RotateCcw, X } from "lucide-react";
import { releaseSam3Model } from "../models/sam3Adapter";

type MemoryManagerProps = {
  imageBytes: number;
  imageCount: number;
};

type MemorySnapshot = {
  used: number | null;
  limit: number | null;
};

type PerformanceWithMemory = Performance & {
  memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number };
};

type CleanupEventDetail = { tasks: Promise<void>[] };

function formatBytes(bytes: number | null) {
  if (bytes === null || !Number.isFinite(bytes)) return "Unavailable";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function readMemory(): MemorySnapshot {
  const memory = (performance as PerformanceWithMemory).memory;
  return memory
    ? { used: memory.usedJSHeapSize, limit: memory.jsHeapSizeLimit }
    : { used: null, limit: null };
}

export function MemoryManager({ imageBytes, imageCount }: MemoryManagerProps) {
  const [snapshot, setSnapshot] = useState<MemorySnapshot>(readMemory);
  const [open, setOpen] = useState(false);
  const [isReleasingModels, setIsReleasingModels] = useState(false);
  const [lastModelCleanup, setLastModelCleanup] = useState("");
  const [isCleaningHistory, setIsCleaningHistory] = useState(false);
  const [lastCleanup, setLastCleanup] = useState("");
  const [cleanupMessage, setCleanupMessage] = useState("");
  const estimatedDecodedBytes = imageBytes;
  const percent = useMemo(() => snapshot.used && snapshot.limit
    ? Math.min(100, Math.round(snapshot.used / snapshot.limit * 100))
    : null, [snapshot]);

  useEffect(() => {
    const update = () => setSnapshot(readMemory());
    update();
    const interval = window.setInterval(update, 5000);
    return () => window.clearInterval(interval);
  }, []);

  async function releaseAiModels() {
    if (isReleasingModels) return;
    setIsReleasingModels(true);
    setCleanupMessage("");
    const tasks: Promise<void>[] = [];
    window.dispatchEvent(new CustomEvent<CleanupEventDetail>("maskforge:release-ai-models", { detail: { tasks } }));
    // SAM 3 intentionally keeps a shared worker alive between images. Release its
    // ONNX sessions and terminate that worker even when the editor is not mounted.
    tasks.push(releaseSam3Model());
    const results = await Promise.allSettled(tasks);
    const failed = results.filter(result => result.status === "rejected").length;
    setLastModelCleanup(new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
    setCleanupMessage(failed
      ? `Model cleanup finished with ${failed} resource cleanup issue(s). Reload AI Assist if needed.`
      : "AI model workers and inference sessions were released. The browser may reclaim memory asynchronously.");
    setIsReleasingModels(false);
    setSnapshot(readMemory());
  }

  function cleanTemporaryMemory() {
    if (isCleaningHistory) return;
    setIsCleaningHistory(true);
    window.dispatchEvent(new CustomEvent("maskforge:memory-cleanup"));
    setLastCleanup(new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
    setSnapshot(readMemory());
    setIsCleaningHistory(false);
  }

  return (
    <div className="annotate-memory-manager">
      <button
        type="button"
        className={`annotate-memory-trigger${percent !== null && percent >= 80 ? " is-high" : ""}`}
        onClick={() => setOpen(value => !value)}
        aria-expanded={open}
        aria-label="Open memory manager"
      >
        <Activity size={14} />
        <span>{snapshot.used === null ? "Memory" : formatBytes(snapshot.used)}</span>
        <ChevronUp size={13} className={open ? "is-open" : ""} />
      </button>
      {open && (
        <section className="annotate-memory-panel" aria-label="Memory manager">
          <header className="annotate-memory-heading">
            <div><span className="section-kicker">RESOURCE MONITOR</span><h3>Memory manager</h3></div>
            <button type="button" onClick={() => setOpen(false)} aria-label="Close memory manager"><X size={15} /></button>
          </header>
          <div className="annotate-memory-primary">
            <strong>{formatBytes(snapshot.used)}</strong>
            <span>JavaScript heap in this tab</span>
          </div>
          {percent !== null && (
            <div className="annotate-memory-meter" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
              <span style={{ width: `${percent}%` }} />
            </div>
          )}
          <div className="annotate-memory-stats">
            <div><span>Heap limit</span><strong>{formatBytes(snapshot.limit)}</strong></div>
            <div><span>Image library</span><strong>{imageCount} files</strong></div>
            <div><span>Estimated decoded image data</span><strong>{formatBytes(estimatedDecodedBytes)}</strong></div>
          </div>
          <p className="annotate-memory-note">
            Heap metrics are browser-dependent. Decoded image memory is an estimate; browser and GPU memory may not be included.
          </p>
          <div className="annotate-memory-actions">
            <button type="button" className="annotate-memory-release-models" onClick={() => void releaseAiModels()} disabled={isReleasingModels}>
              <Cpu size={14} /> {isReleasingModels ? "Releasing AI models…" : "Release AI model memory"}
            </button>
            {lastModelCleanup && <span className="annotate-memory-cleanup-time">Model cleanup requested at {lastModelCleanup}</span>}
            {cleanupMessage && <p className="annotate-memory-cleanup-message" role="status">{cleanupMessage}</p>}
            <button type="button" className="annotate-memory-clean" onClick={cleanTemporaryMemory} disabled={isCleaningHistory}>
              <RotateCcw size={14} /> {isCleaningHistory ? "Releasing history…" : "Release temporary editing history"}
            </button>
            {lastCleanup && <span className="annotate-memory-cleanup-time">History cleanup requested at {lastCleanup}</span>}
          </div>
          <span className="annotate-memory-footnote">Saved images and annotations are never removed. Releasing model memory does not clear downloaded model files from browser storage.</span>
        </section>
      )}
    </div>
  );
}
