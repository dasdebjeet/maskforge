import { test, expect } from "@playwright/test";

test("YOLOE real ONNX model initializes and completes a browser inference", async ({ page }) => {
  await page.goto("/");
  const result = await page.evaluate(async () => {
    const profileResponse = await fetch("/models/yoloe-26n-seg/yoloe-26n-seg-profile.json", { cache: "no-store" });
    if (!profileResponse.ok) throw new Error("YOLOE profile fetch failed: HTTP " + profileResponse.status);
    const profile = await profileResponse.json();
    const modelResponse = await fetch("/models/yoloe-26n-seg/yoloe-26n-seg.onnx", { cache: "no-store" });
    if (!modelResponse.ok) throw new Error("YOLOE ONNX fetch failed: HTTP " + modelResponse.status);
    const model = await modelResponse.arrayBuffer();
    if (!model.byteLength) throw new Error("YOLOE ONNX model is empty.");

    const worker = new Worker("/src/features/models/yolo.worker.ts", { type: "module" });
    const waitFor = (id, timeoutMs = 240_000) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        worker.terminate();
        reject(new Error("YOLOE worker timed out waiting for message " + id));
      }, timeoutMs);
      const onMessage = event => {
        if (event.data.id !== id) return;
        if (event.data.type === "fallback" || event.data.type === "progress") return;
        clearTimeout(timer);
        worker.removeEventListener("message", onMessage);
        if (event.data.type === "error") reject(new Error("YOLOE worker " + event.data.stage + " failed: " + event.data.message));
        else resolve(event.data);
      };
      worker.addEventListener("message", onMessage);
    });

    try {
      const initialized = waitFor(1);
      worker.postMessage({ id: 1, type: "init", model, classNames: profile.prompts }, [model]);
      const ready = await initialized;
      if (ready.type !== "ready") throw new Error("YOLOE worker did not become ready.");

      const canvas = new OffscreenCanvas(640, 640);
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Could not create inference fixture canvas.");
      context.fillStyle = "#777";
      context.fillRect(0, 0, 640, 640);
      context.fillStyle = "#e5e5e5";
      context.fillRect(180, 100, 280, 420);
      const bitmap = await createImageBitmap(canvas);
      const predicted = waitFor(2);
      worker.postMessage({ id: 2, type: "predict", bitmap, threshold: 0.1 }, [bitmap]);
      const predictions = await predicted;
      if (predictions.type !== "predictions" || !Array.isArray(predictions.candidates)) {
        throw new Error("YOLOE did not return a predictions response.");
      }
      const disposed = waitFor(3, 30_000);
      worker.postMessage({ id: 3, type: "dispose" });
      await disposed;
      return {
        backend: ready.backend,
        inputWidth: ready.inputWidth,
        inputHeight: ready.inputHeight,
        outputContract: ready.contract,
        candidateCount: predictions.candidates.length,
        modelBytes: modelResponse.headers.get("content-length"),
      };
    } finally {
      worker.terminate();
    }
  });

  expect(result.inputWidth).toBeGreaterThan(0);
  expect(result.inputHeight).toBeGreaterThan(0);
  expect(result.outputContract).toBe("yoloe-raw");
  expect(["webgpu", "wasm"]).toContain(result.backend);
  expect(result.candidateCount).toBeGreaterThanOrEqual(0);
});

