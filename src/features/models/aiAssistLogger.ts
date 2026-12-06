export type AiAssistLogLevel = "debug" | "info" | "warn" | "error";

type AiAssistLogDetails = Record<string, unknown>;

export function logAiAssist(
  model: string,
  event: string,
  details: AiAssistLogDetails = {},
  level: AiAssistLogLevel = "info",
): void {
  const entry = {
    timestamp: new Date().toISOString(),
    model,
    event,
    ...details,
  };

  const prefix = `[MaskForge AI Assist][${model}]`;
  const logger = console[level] ?? console.log;
  logger(prefix, entry);
}
