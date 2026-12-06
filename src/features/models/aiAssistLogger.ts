export type AiAssistLogLevel = "debug" | "info" | "warn" | "error";
export type AiAssistLogEntry = { timestamp: string; model: string; event: string; details: Record<string, unknown> };
type Listener = (entries: AiAssistLogEntry[]) => void;

const history: AiAssistLogEntry[] = [];
const listeners = new Set<Listener>();

export function getAiAssistLogHistory(): AiAssistLogEntry[] { return history.slice(); }
export function subscribeAiAssistLogs(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export function clearAiAssistLogHistory(): void {
  history.length = 0;
  listeners.forEach(listener => listener([]));
}

export function logAiAssist(model: string, event: string, details: Record<string, unknown> = {}, level: AiAssistLogLevel = "info"): void {
  const safeDetails = Object.fromEntries(Object.entries(details).map(([key, value]) => [key, value instanceof Error ? { name: value.name, message: value.message, stack: value.stack } : value]));
  const entry: AiAssistLogEntry = { timestamp: new Date().toISOString(), model, event, details: safeDetails };
  const prefix = `[MaskForge AI Assist][${model}]`;
  const logger = console[level] ?? console.log;
  logger(prefix, { timestamp: entry.timestamp, event, ...details });
  history.push(entry);
  if (history.length > 160) history.splice(0, history.length - 160);
  const snapshot = history.slice();
  listeners.forEach(listener => listener(snapshot));
}