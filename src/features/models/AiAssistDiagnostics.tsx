import { useEffect, useState } from "react";
import { clearAiAssistLogHistory, getAiAssistLogHistory, subscribeAiAssistLogs, type AiAssistLogEntry } from "./aiAssistLogger";

export function AiAssistDiagnostics() {
  const [entries, setEntries] = useState<AiAssistLogEntry[]>(getAiAssistLogHistory);
  useEffect(() => subscribeAiAssistLogs(setEntries), []);

  return <section className="ai-diagnostics-panel" aria-label="AI Assist diagnostics">
    <div className="ai-diagnostics-heading">
      <span>DIAGNOSTICS</span>
      <span>{entries.length} EVENTS</span>
      <button type="button" onClick={clearAiAssistLogHistory} disabled={!entries.length}>Clear</button>
    </div>
    <div className="ai-diagnostics-list" role="log" aria-live="off">
      {entries.length ? entries.slice().reverse().map((entry, index) => <article className="ai-diagnostic-entry" key={entry.timestamp + entry.model + entry.event + index}>
        <time dateTime={entry.timestamp}>{new Date(entry.timestamp).toLocaleTimeString()}</time>
        <div><strong>[{entry.model}] {entry.event}</strong>
          {Object.keys(entry.details).length > 0 && <small>{JSON.stringify(entry.details)}</small>}
        </div>
      </article>) : <p className="ai-diagnostics-empty">Runtime and inference events will appear here.</p>}
    </div>
  </section>;
}