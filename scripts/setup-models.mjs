import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { access, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const modelsRoot = join(root, "public", "models");
const manifestPath = join(modelsRoot, "manifest.json");
const force = process.argv.includes("--force");
const checkOnly = process.argv.includes("--check");
const repo = "dasdebjeet/maskforge";

async function exists(path) { try { await access(path); return true; } catch { return false; } }
function log(message) { console.log(`[models] ${message}`); }

async function download(url, destination, expected = {}) {
  await mkdir(dirname(destination), { recursive: true });
  if (!force && await exists(destination)) {
    const current = await stat(destination);
    if (current.size > 0 && (!expected.size || current.size === expected.size)) {
      if (!expected.digest) { log(`Already present: ${destination.replace(modelsRoot + "/", "")}`); return; }
      const hash = createHash("sha256");
      const bytes = await readFile(destination);
      hash.update(bytes);
      if (hash.digest("hex") === expected.digest) { log(`Verified existing: ${destination.replace(modelsRoot + "/", "")}`); return; }
    }
    log(`Replacing incomplete or invalid file: ${destination.replace(modelsRoot + "/", "")}`);
  }
  const temporary = destination + ".download";
  await rm(temporary, { force: true });
  log(`Downloading ${destination.replace(modelsRoot + "/", "")}${expected.size ? ` (${(expected.size / 1048576).toFixed(1)} MiB)` : ""}`);
  const response = await fetch(url, { redirect: "follow" });
  if (!response.ok || !response.body) throw new Error(`Download failed (HTTP ${response.status}): ${url}`);
  if ((response.headers.get("content-type") ?? "").includes("text/html")) throw new Error("The asset server returned HTML instead of a model file.");
  const hash = createHash("sha256");
  let received = 0;
  let lastProgress = -1;
  const meter = new Transform({
    transform(chunk, _encoding, callback) {
      received += chunk.length;
      hash.update(chunk);
      const total = expected.size || Number(response.headers.get("content-length"));
      if (Number.isFinite(total) && total > 0) {
        const progress = Math.min(100, Math.floor(received / total * 100));
        if (progress === 100 || progress >= lastProgress + 5) { lastProgress = progress; console.log(`[progress] ${basename(destination)} ${progress}`); }
      }
      if (expected.size && received > expected.size) return callback(new Error("Downloaded asset exceeded its published size."));
      callback(null, chunk);
    },
  });
  try {
    await pipeline(Readable.fromWeb(response.body), meter, createWriteStream(temporary));
    const digest = hash.digest("hex");
    if (expected.size && received !== expected.size) throw new Error(`Size mismatch: expected ${expected.size}, received ${received}.`);
    if (expected.digest && digest !== expected.digest) throw new Error(`SHA-256 mismatch for ${destination}.`);
    await rename(temporary, destination);
    log(`Verified ${destination.replace(modelsRoot + "/", "")} · ${received.toLocaleString()} bytes · sha256:${digest.slice(0, 12)}…`);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

async function releaseAsset(tag, filename) {
  const response = await fetch(`https://api.github.com/repos/${repo}/releases/tags/${encodeURIComponent(tag)}`, {
    headers: { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
  });
  if (!response.ok) throw new Error(`Could not inspect release ${tag} (HTTP ${response.status}).`);
  const release = await response.json();
  const asset = release.assets?.find(item => item.name === filename);
  if (!asset) throw new Error(`Release ${tag} does not contain ${filename}.`);
  return {
    url: asset.browser_download_url,
    size: asset.size,
    digest: asset.digest?.startsWith("sha256:") ? asset.digest.slice(7) : undefined,
  };
}

async function downloadRelease(model, filename) {
  const destination = join(modelsRoot, model.id, filename);
  // Resolve published metadata before accepting an existing file. download()
  // verifies size and SHA-256 and atomically replaces stale or truncated assets.
  const metadata = await releaseAsset(model.release.tag, filename);
  await download(metadata.url, destination, metadata);
}

async function prepareSam21(model) {
  const target = join(modelsRoot, model.id);
  for (const filename of model.assets.webgpu) await downloadRelease(model, filename);
  await downloadRelease(model, model.assets.wasmDecoder);
  const parts = model.assets.wasmEncoderParts;
  const partPaths = parts.map(name => join(target, name));

  if (!force) {
    let complete = true;
    for (const path of partPaths) {
      try { if ((await stat(path)).size <= 0) complete = false; }
      catch { complete = false; }
    }
    if (complete) {
      log("Verified existing split SAM 2.1 WASM encoder; skipping release metadata lookup.");
      return;
    }
  }

  const encoderMeta = await releaseAsset(model.release.tag, "vision_encoder.onnx");
  const full = join(target, "vision_encoder.onnx");
  await download(encoderMeta.url, full, encoderMeta);
  const bytes = await readFile(full);
  const splitAt = Math.min(model.delivery.chunkSizeBytes, bytes.length);
  const buffers = [bytes.subarray(0, splitAt), bytes.subarray(splitAt)];
  for (let index = 0; index < parts.length; index++) {
    const path = partPaths[index];
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path + ".download", buffers[index]);
    await rename(path + ".download", path);
    log(`Prepared ${parts[index]} · ${buffers[index].length.toLocaleString()} bytes`);
  }
  await rm(full, { force: true });
}

async function prepareSam3(model) {
  const base = `https://raw.githubusercontent.com/${repo}/${model.delivery.branch}/`;
  const directory = join(modelsRoot, model.id);
  await mkdir(directory, { recursive: true });

  let chunkManifest = null;
  if (!force) {
    try {
      const localManifest = JSON.parse(await readFile(join(directory, "manifest.json"), "utf8"));
      if (localManifest.release === model.release.tag) {
        let complete = true;
        for (const asset of Object.values(localManifest.assets ?? {})) {
          if (!Array.isArray(asset.parts) || asset.parts.length === 0) { complete = false; break; }
          for (const name of asset.parts) {
            const asset = Object.values(localManifest.assets ?? {}).find(value => value.parts?.includes(name));
            const partIndex = asset?.parts?.indexOf(name) ?? -1;
            const expectedSize = asset && partIndex >= 0
              ? (partIndex === asset.parts.length - 1
                ? asset.bytes - localManifest.chunkBytes * (asset.parts.length - 1)
                : localManifest.chunkBytes)
              : 0;
            try { if ((await stat(join(directory, name))).size !== expectedSize || expectedSize <= 0) complete = false; }
            catch { complete = false; }
          }
        }
        if (complete) {
          chunkManifest = localManifest;
          log("Using verified local SAM 3 chunk manifest; skipping network metadata lookup.");
        }
      }
    } catch {
      // No usable local manifest; fetch it during initial setup.
    }
  }

  if (!chunkManifest) {
    const response = await fetch(model.delivery.manifestUrl, { cache: "no-store" });
    if (!response.ok) throw new Error(`SAM 3 asset manifest request failed (HTTP ${response.status}).`);
    chunkManifest = await response.json();
    if (chunkManifest.release !== model.release.tag) throw new Error("SAM 3 manifest release does not match public/models/manifest.json.");
    await writeFile(join(directory, "manifest.json"), JSON.stringify(chunkManifest, null, 2) + "\\n");
  }

  for (const [assetName, asset] of Object.entries(chunkManifest.assets ?? {})) {
    let total = 0;
    for (let index = 0; index < (asset.parts ?? []).length; index++) {
      const part = asset.parts[index];
      const partUrl = new URL(part, base).toString();
      const partPath = join(directory, part);
      const partMeta = { size: index === asset.parts.length - 1 ? asset.bytes - chunkManifest.chunkBytes * (asset.parts.length - 1) : chunkManifest.chunkBytes };
      await download(partUrl, partPath, partMeta);
      total += (await stat(partPath)).size;
    }
    if (typeof asset.bytes === "number" && total !== asset.bytes) throw new Error(`SAM 3 ${assetName} assembled size mismatch: ${total}/${asset.bytes}.`);
    log(`SAM 3 asset ready: ${assetName} · ${total.toLocaleString()} bytes`);
  }
}

async function prepareSingleFileModel(model) {
  const files = [model.assets.default, model.assets.profile].filter(Boolean);
  for (const filename of files) await downloadRelease(model, filename);
}

async function prepareRuntime(version) {
  const runtimeDirectory = join(modelsRoot, "onnxruntime");
  const versionMarker = join(runtimeDirectory, ".runtime-version");
  let installedVersion = null;
  try { installedVersion = (await readFile(versionMarker, "utf8")).trim(); } catch { /* no version marker */ }
  if (installedVersion !== version) {
    log(`ONNX Runtime version mismatch (installed: ${installedVersion ?? "unknown"}, required: ${version}); refreshing local runtime assets.`);
    await rm(runtimeDirectory, { recursive: true, force: true });
  }
  await mkdir(runtimeDirectory, { recursive: true });
  const base = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${version}/dist/`;
  const files = [
    "ort.webgpu.min.mjs",
    "ort-wasm-simd-threaded.mjs",
    "ort-wasm-simd-threaded.wasm",
    "ort-wasm-simd-threaded.jsep.mjs",
    "ort-wasm-simd-threaded.jsep.wasm",
    // The WebGPU build dynamically imports the Asyncify variant at runtime.
    "ort-wasm-simd-threaded.asyncify.mjs",
    "ort-wasm-simd-threaded.asyncify.wasm",
  ];
  for (const filename of files) {
    await download(new URL(filename, base).toString(), join(runtimeDirectory, filename));
  }
  await writeFile(versionMarker, version + "\n", "utf8");
}

async function checkStatus(manifest) {
  const result = {};
  for (const [id, model] of Object.entries(manifest.models ?? {})) {
    const directory = join(modelsRoot, id);
    let required = [];
    if (id === "sam2.1-tiny") {
      required = [...model.assets.webgpu, model.assets.wasmDecoder, ...model.assets.wasmEncoderParts]
        .map(name => ({ name }));
    } else if (id === "sam3") {
      try {
        const chunkManifest = JSON.parse(await readFile(join(directory, "manifest.json"), "utf8"));
        required = Object.values(chunkManifest.assets ?? {}).flatMap(asset => (asset.parts ?? []).map((name, index) => ({
          name,
          expectedSize: index === asset.parts.length - 1
            ? asset.bytes - chunkManifest.chunkBytes * (asset.parts.length - 1)
            : chunkManifest.chunkBytes,
        })));
      } catch { required = []; }
    } else {
      required = [model.assets.default, model.assets.profile].filter(Boolean)
        .map(name => ({ name, expectedSize: model.assetMetadata?.[name]?.size }));
    }
    const checks = await Promise.all(required.map(async asset => {
      try {
        const size = (await stat(join(directory, asset.name))).size;
        return size > 0 && (!asset.expectedSize || size === asset.expectedSize);
      } catch { return false; }
    }));
    result[id] = { ready: required.length > 0 && checks.every(Boolean), present: checks.filter(Boolean).length, total: required.length };
  }
  return result;
}

async function main() {
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  await mkdir(modelsRoot, { recursive: true });
  if (checkOnly) { console.log(JSON.stringify(await checkStatus(manifest))); return; }
  const models = manifest.models ?? {};
  const sam = models["sam2.1-tiny"];
  const sam3 = models.sam3;
  if (!sam || !sam3) throw new Error("Model manifest is missing SAM 2.1 or SAM 3.");
  await prepareRuntime("1.31.1");
  await prepareSam21({ ...sam, id: "sam2.1-tiny" });
  await prepareSam3({ ...sam3, id: "sam3" });
  for (const id of ["yolo11n-seg", "yolo26n-seg", "yoloe-26n-seg"]) {
    const model = models[id];
    if (!model) throw new Error(`Model manifest is missing ${id}.`);
    await prepareSingleFileModel({ ...model, id });
  }
  const status = await checkStatus(manifest);
  const incomplete = Object.entries(status).filter(([, value]) => !value.ready);
  if (incomplete.length) throw new Error("Some model assets are still missing: " + incomplete.map(([id]) => id).join(", "));
  log("All five model integrations are downloaded and verified. Restart or refresh the Vite dev server.");
}

main().catch(error => {
  console.error("[models] Setup failed:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
