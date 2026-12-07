import { useEffect, useState } from "react";
import { clearAiAssistLogHistory, getAiAssistLogHistory, subscribeAiAssistLogs, type AiAssistLogEntry } from "./aiAssistLogger";

export function AiAssistDiagnostics() {
  const [entries, setEntries] = useState<AiAssistLogEntry[]>(getAiAssistLogHistory);
  const [copyStatus, setCopyStatus] = useState("Copy");
  useEffect(() => subscribeAiAssistLogs(setEntries), []);

  const copyEntries = async () => {
    const content = entries.slice().reverse().map(entry => {
      const time = new Date(entry.timestamp).toLocaleTimeString();
      const details = Object.keys(entry.details).length > 0 ? ` ${JSON.stringify(entry.details)}` : "";
      return `[${time}] [${entry.model}] ${entry.event}${details}`;
    }).join("\\n");

    try {
      await navigator.clipboard.writeText(content);
      setCopyStatus("Copied");
    } catch {
      setCopyStatus("Copy failed");
    }
  };

  return <details className="ai-diagnostics-panel">
    <summary className="ai-diagnostics-summary">
      <span>DIAGNOSTICS</span>
      <span>{entries.length} EVENTS</span>
      <span className="ai-diagnostics-disclosure" aria-hidden="true" />
    </summary>
    <div className="ai-diagnostics-content">
      <div className="ai-diagnostics-heading">
        <span>RECENT RUNTIME EVENTS</span>
        <div className="ai-diagnostics-actions">
          <button type="button" onClick={clearAiAssistLogHistory} disabled={!entries.length}>Clear</button>
          <button type="button" onClick={() => void copyEntries()} disabled={!entries.length}>{copyStatus}</button>
        </div>
      </div>
      <div className="ai-diagnostics-list" role="log" aria-live="off">
      {entries.length ? entries.slice().reverse().map((entry, index) => <article className="ai-diagnostic-entry" key={entry.timestamp + entry.model + entry.event + index}>
        <time dateTime={entry.timestamp}>{new Date(entry.timestamp).toLocaleTimeString()}</time>
        <div><strong>[{entry.model}] {entry.event}</strong>
          {Object.keys(entry.details).length > 0 && <small>{JSON.stringify(entry.details)}</small>}
        </div>
      </article>) : <p className="ai-diagnostics-empty">Runtime and inference events will appear here.</p>}
      </div>
    </div>
  </details>;
}