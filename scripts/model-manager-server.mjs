import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const port = Number(process.env.MASKFORGE_MODEL_MANAGER_PORT || 4179);
const allowedOrigins = new Set([
  "http://localhost:5173", "http://127.0.0.1:5173",
  "http://localhost:4173", "http://127.0.0.1:4173",
]);
const clients = new Set();
let job = null;
let lastStatus = { state: "idle", message: "Ready" };

function send(res, status, payload, origin) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...(origin && allowedOrigins.has(origin) ? {
      "Access-Control-Allow-Origin": origin,
      "Vary": "Origin",
    } : {}),
  });
  res.end(JSON.stringify(payload));
}
function publish(event, data) {
  lastStatus = { ...data, event, updatedAt: Date.now() };
  const frame = `event: ${event}\ndata: ${JSON.stringify(lastStatus)}\n\n`;
  for (const client of clients) client.write(frame);
}
function isLocalRequest(req) {
  const origin = req.headers.origin;
  const host = req.headers.host ?? "";
  const localHost = host === "localhost" || host.startsWith("localhost:") || host === "127.0.0.1" || host.startsWith("127.0.0.1:");
  return (!origin || allowedOrigins.has(origin)) && localHost;
}
async function getStatus() {
  return await new Promise(resolveStatus => {
    const child = spawn(process.execPath, ["scripts/setup-models.mjs", "--check"], {
      cwd: root, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.on("data", chunk => { output += chunk.toString(); });
    child.stderr.on("data", () => {});
    child.on("error", error => resolveStatus({ state: "error", message: error.message }));
    child.on("close", code => {
      try { resolveStatus({ state: code === 0 ? "ready" : "error", models: JSON.parse(output.trim()) }); }
      catch { resolveStatus({ state: "error", message: "Could not read local model status." }); }
    });
  });
}

const server = createServer(async (req, res) => {
  const origin = req.headers.origin;
  if (!isLocalRequest(req)) return send(res, 403, { error: "Local Model Manager only accepts requests from MaskForge on this computer." }, origin);
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Max-Age": "600",
      "Vary": "Origin",
    });
    return res.end();
  }
  const path = new URL(req.url ?? "/", `http://127.0.0.1:${port}`).pathname;
  if (req.method === "GET" && path === "/api/health") return send(res, 200, { ok: true, service: "MaskForge Local Model Manager" }, origin);
  if (req.method === "GET" && path === "/api/status") {
    const status = await getStatus();
    return send(res, 200, { ...status, downloading: Boolean(job) }, origin);
  }
  if (req.method === "GET" && path === "/api/events") {
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      ...(origin && allowedOrigins.has(origin) ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" } : {}),
    });
    res.write(`event: status\ndata: ${JSON.stringify(lastStatus)}\n\n`);
    clients.add(res);
    req.on("close", () => clients.delete(res));
    return;
  }
  if (req.method === "POST" && path === "/api/download") {
    if (job) return send(res, 409, { error: "A model download is already running." }, origin);
    publish("start", { state: "downloading", message: "Preparing model downloads" });
    job = spawn(process.execPath, ["scripts/setup-models.mjs"], {
      cwd: root, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
    });
    job.stdout.on("data", chunk => {
      for (const line of chunk.toString().split(/\r?\n/).filter(Boolean)) {
        const progress = line.match(/^\[progress\] (.+) (\d+)$/);
        if (progress) publish("progress", { state: "downloading", asset: progress[1], progress: Number(progress[2]), message: `Downloading ${progress[1]} · ${progress[2]}%` });
        else publish("log", { state: "downloading", message: line });
      }
    });
    job.stderr.on("data", chunk => {
      for (const line of chunk.toString().split(/\r?\n/).filter(Boolean)) publish("log", { state: "downloading", level: "error", message: line });
    });
    job.on("error", error => {
      publish("complete", { state: "error", message: error.message });
      job = null;
    });
    job.on("close", code => {
      publish("complete", { state: code === 0 ? "ready" : "error", message: code === 0 ? "All model assets are ready." : `Model setup exited with code ${code}.` });
      job = null;
    });
    return send(res, 202, { accepted: true }, origin);
  }
  return send(res, 404, { error: "Not found." }, origin);
});

server.listen(port, "127.0.0.1", () => {
  console.log(`[MaskForge Model Manager] Listening at http://127.0.0.1:${port}`);
  console.log("[MaskForge Model Manager] Keep this terminal running while using /annotate.");
});
