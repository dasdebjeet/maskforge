import { LoaderCircle, X, FileImage, ArrowRight } from "lucide-react";

type Props = {
  mode: "loading" | "confirm";
  title: string;
  description: string;
  detail?: string;
  progress?: number | null;
  onConfirm?: () => void;
  onCancel?: () => void;
};

export function DatasetImportDialog({ mode, title, description, detail, progress, onConfirm, onCancel }: Props) {
  return <div className="dataset-import-backdrop" role="presentation">
    <section className="dataset-import-dialog" role={mode === "confirm" ? "alertdialog" : "dialog"} aria-modal="true" aria-labelledby="dataset-import-title" aria-describedby="dataset-import-description">
      <div className="dataset-import-dialog-top">
        <span className="section-kicker">{mode === "loading" ? "DATASET IMPORT" : "IMPORT CONFIRMATION"}</span>
        {mode === "confirm" && <button type="button" className="icon-button small" onClick={onCancel} aria-label="Close import confirmation"><X size={15}/></button>}
      </div>
      <div className={mode === "loading" ? "dataset-import-icon is-loading" : "dataset-import-icon"}>{mode === "loading" ? <LoaderCircle size={21}/> : <FileImage size={21}/>}</div>
      <h2 id="dataset-import-title">{title}</h2>
      <p id="dataset-import-description">{description}</p>
      {detail && <div className="dataset-import-detail">{detail}</div>}
      {mode === "loading" ? <div className="dataset-import-progress" aria-label="Import progress">
        <span style={{ width: progress == null ? "34%" : progress + "%", animation: progress == null ? undefined : "none" }}/>
      </div> : <div className="dataset-import-dialog-actions">
        <button type="button" className="cancel-button" onClick={onCancel}>Cancel</button>
        <button type="button" className="dataset-import-confirm" onClick={onConfirm}>Import dataset <ArrowRight size={14}/></button>
      </div>}
      {mode === "loading" && <span className="dataset-import-footnote">Keep this tab open while MaskForge prepares your dataset.</span>}
    </section>
  </div>;
}
