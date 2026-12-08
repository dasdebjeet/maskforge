import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, Download, HardDriveDownload, LoaderCircle, X, AlertCircle, WifiOff } from "lucide-react";

const MANAGER_URL = "http://127.0.0.1:4179";
const LOCAL_APP_HOSTS = new Set(["localhost", "127.0.0.1"]);
const MODEL_LABELS = [
  { id: "sam2.1-tiny", name: "SAM 2.1 Tiny", detail: "Interactive point and box segmentation" },
  { id: "sam3", name: "SAM 3", detail: "Promptable image segmentation" },
  { id: "yolo11n-seg", name: "YOLO11n-seg", detail: "Instance segmentation" },
  { id: "yolo26n-seg", name: "YOLO26n-seg", detail: "Instance segmentation" },
  { id: "yoloe-26n-seg", name: "YOLOE-26n-seg", detail: "Promptable segmentation" },
  { id: "onnxruntime-web", name: "ONNX Runtime Web", detail: "Local WebGPU and WASM execution files" },
] as const;

type ModelState = { ready: boolean; present: number; total: number };
type ManagerStatus = { state?: string; models?: Record<string, ModelState>; downloading?: boolean; message?: string };

export function ModelSetupModal() {
  const [open, setOpen] = useState(false);
  const [managerOnline, setManagerOnline] = useState(false);
  const [models, setModels] = useState<Record<string, ModelState>>({});
  const [downloading, setDownloading] = useState(false);
  const [message, setMessage] = useState("Checking local model files…");
  const [progress, setProgress] = useState(0);
  const [hasChecked, setHasChecked] = useState(false);

  const allReady = useMemo(() => MODEL_LABELS.every(model => models[model.id]?.ready), [models]);

  const refreshStatus = useCallback(async () => {
    if (!LOCAL_APP_HOSTS.has(window.location.hostname)) {
      setManagerOnline(false);
      setMessage("Local model setup is available when running MaskForge from a local checkout.");
      setHasChecked(true);
      return;
    }
    try {
      const response = await fetch(MANAGER_URL + "/api/status", { cache: "no-store" });
      if (!response.ok) throw new Error("Local Model Manager is unavailable.");
      const status = await response.json() as ManagerStatus;
      setManagerOnline(true);
      setModels(status.models ?? {});
      setDownloading(Boolean(status.downloading));
      if (status.downloading) setMessage("A model download is already running.");
      else if (MODEL_LABELS.every(model => status.models?.[model.id]?.ready)) setMessage("All five model integrations are ready on this computer.");
      else setMessage("Some model files are missing. Download them to prepare offline AI Assist.");
    } catch {
      setManagerOnline(false);
      setMessage("Start the Local Model Manager to check and download files into public/models.");
    } finally {
      setHasChecked(true);
    }
  }, []);

  useEffect(() => { void refreshStatus(); }, [refreshStatus]);

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  useEffect(() => {
    if (!hasChecked || !managerOnline || allReady) return;
    setOpen(true);
  }, [hasChecked, managerOnline, allReady]);

  useEffect(() => {
    if (managerOnline || !LOCAL_APP_HOSTS.has(window.location.hostname)) return;
    const retry = window.setInterval(() => { void refreshStatus(); }, 4000);
    return () => window.clearInterval(retry);
  }, [managerOnline, refreshStatus]);

  useEffect(() => {
    if (!managerOnline) return;
    let source: EventSource | null = null;
    try {
      source = new EventSource(MANAGER_URL + "/api/events");
      source.addEventListener("start", () => {
        setProgress(0);
        setDownloading(true);
        setMessage("Downloading model assets…");
      });
      source.addEventListener("progress", event => {
        const payload = JSON.parse((event as MessageEvent<string>).data) as { progress?: number; message?: string };
        setProgress(Math.max(0, Math.min(100, payload.progress ?? 0)));
        if (payload.message) setMessage(payload.message);
      });
      source.addEventListener("log", event => {
        const payload = JSON.parse((event as MessageEvent<string>).data) as { message?: string; level?: string };
        if (payload.message) {
          (payload.level === "error" ? console.error : console.info)(`[MaskForge Model Manager] ${payload.message}`);
          setMessage(payload.message);
        }
      });
      source.addEventListener("complete", event => {
        const payload = JSON.parse((event as MessageEvent<string>).data) as { state?: string; message?: string };
        setDownloading(false);
        setMessage(payload.message ?? "Model download finished.");
        if (payload.state === "ready") void refreshStatus();
        else console.error("[MaskForge Model Manager]", payload.message);
      });
    } catch {
      // The status check below provides the actionable service state.
    }
    return () => source?.close();
  }, [managerOnline, refreshStatus]);

  const startDownload = async () => {
    if (!managerOnline || downloading) return;
    setDownloading(true);
    setMessage("Starting model download…");
    try {
      const response = await fetch(MANAGER_URL + "/api/download", { method: "POST" });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(payload.error ?? `Download request failed (HTTP ${response.status}).`);
      }
      setMessage("Download started. Detailed logs are available in the browser console.");
    } catch (error) {
      setDownloading(false);
      setMessage(error instanceof Error ? error.message : "Could not start model download.");
    }
  };

  if (!open) return null;

  return <div className="model-setup-backdrop" role="presentation" onMouseDown={event => {
    if (event.target === event.currentTarget) setOpen(false);
  }}>
    <section className="model-setup-modal" role="dialog" aria-modal="true" aria-labelledby="model-setup-title">
      <header className="model-setup-header">
        <div className="model-setup-icon"><HardDriveDownload size={19}/></div>
        <button type="button" className="model-setup-close" onClick={() => setOpen(false)} aria-label="Close model setup"><X size={17}/></button>
      </header>
      <span className="section-kicker">OFFLINE AI ASSIST</span>
      <h2 id="model-setup-title">Prepare your models</h2>
      <p className="model-setup-description">Download the model assets once. Expect roughly 2 GB for all five models and the runtime. MaskForge will keep them in your local <code>public/models/</code> folder for offline use when running this project locally.</p>

      <div className="model-setup-list">
        {MODEL_LABELS.map(model => {
          const status = models[model.id];
          const ready = Boolean(status?.ready);
          return <div className="model-setup-row" key={model.id}>
            <span className={`model-setup-status${ready ? " is-ready" : ""}`}>{ready ? <Check size={13}/> : <span/>}</span>
            <div><strong>{model.name}</strong><span>{model.detail}</span></div>
            <small>{ready ? "Ready" : status ? `${status.present}/${status.total}` : "Missing"}</small>
          </div>;
        })}
      </div>

      {!managerOnline && <div className="model-setup-service-note"><WifiOff size={15}/><span>Local Model Manager is not running. In a terminal at the MaskForge project root, run <code>npm run models:manager</code>, then reopen this modal.</span></div>}
      {managerOnline && !allReady && !downloading && <div className="model-setup-service-note"><AlertCircle size={15}/><span>Downloads require an internet connection. Once completed, model files are available locally.</span></div>}
      <div className="model-setup-footer">
        {downloading && <div className="model-setup-progress" role="progressbar" aria-label="Current model asset download" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}><span style={{ width: `${progress}%` }}/></div>}
        <span className={allReady ? "is-ready" : ""}>{message}</span>
        <div>
          {!managerOnline && <button type="button" className="model-setup-secondary" onClick={() => void refreshStatus()}>Retry connection</button>}
          <button type="button" className="model-setup-secondary" onClick={() => setOpen(false)}>Close</button>
          <button type="button" className="model-setup-primary" onClick={() => void startDownload()} disabled={!managerOnline || downloading || allReady}>
            {downloading ? <LoaderCircle size={14} className="is-spinning"/> : allReady ? <Check size={14}/> : <Download size={14}/>}
            {downloading ? "Downloading…" : allReady ? "Models ready" : "Download all"}
          </button>
        </div>
      </div>
    </section>
  </div>;
}
