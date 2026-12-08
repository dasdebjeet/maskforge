import { useEffect, useMemo, useState } from "react";
import { Activity, ChevronUp, RotateCcw, X } from "lucide-react";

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
  const [lastCleanup, setLastCleanup] = useState("");
  const estimatedDecodedBytes = imageBytes * 4;
  const percent = useMemo(() => snapshot.used && snapshot.limit
    ? Math.min(100, Math.round(snapshot.used / snapshot.limit * 100))
    : null, [snapshot]);

  useEffect(() => {
    const update = () => setSnapshot(readMemory());
    update();
    const interval = window.setInterval(update, 5000);
    return () => window.clearInterval(interval);
  }, []);

  function cleanTemporaryMemory() {
    window.dispatchEvent(new CustomEvent("maskforge:memory-cleanup"));
    setLastCleanup(new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
    setSnapshot(readMemory());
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
          <button type="button" className="annotate-memory-clean" onClick={cleanTemporaryMemory}>
            <RotateCcw size={14} /> Release temporary editing history
          </button>
          {lastCleanup && <span className="annotate-memory-cleanup-time">Cleanup requested at {lastCleanup}</span>}
          <span className="annotate-memory-footnote">Saved images and annotations are never removed by cleanup.</span>
        </section>
      )}
    </div>
  );
}
