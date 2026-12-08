import { test, expect } from "@playwright/test";

test("YOLOE discards an HTML response from its persistent JSON cache and reloads the prompt profile", async ({ page }) => {
  const validProfile = {
    schemaVersion: 1,
    model: "yoloe-26n-seg",
    profile: "coco-80",
    promptMode: "text-embeddings-baked-at-export",
    prompts: ["person", "bicycle", "car"],
  };
  let profileRequests = 0;
  await page.route("**/models/yoloe-26n-seg/yoloe-26n-seg-profile.json", async route => {
    profileRequests++;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(validProfile),
    });
  });

  await page.goto("/");
  const result = await page.evaluate(async () => {
    const cacheUrl = new URL("/models/yoloe-26n-seg/yoloe-26n-seg-profile.json", location.origin);
    cacheUrl.searchParams.set("maskforge-model-version", "v1");
    const cache = await caches.open("maskforge-model-assets-v1");
    await cache.put(cacheUrl.toString(), new Response("<!doctype html><html>stale SPA fallback</html>", {
      headers: { "content-type": "text/html" },
    }));

    const { loadModelAssetBuffer } = await import("/src/features/models/modelAssetManager.ts");
    const diagnostics = [];
    const bytes = await loadModelAssetBuffer("yoloe-26n-seg", "yoloe-26n-seg-profile.json", {
      onDiagnostic: (event, details) => diagnostics.push({ event, details }),
    });
    return {
      profile: JSON.parse(new TextDecoder().decode(bytes)),
      diagnostics,
    };
  });

  expect(result.profile.model).toBe("yoloe-26n-seg");
  expect(result.profile.prompts).toContain("person");
  expect(result.diagnostics.some(item => item.event === "asset-cache-invalidated")).toBe(true);
  expect(profileRequests).toBe(1);
});

test("YOLO11 rejects and invalidates a truncated cached ONNX checkpoint", async ({ page }) => {
  let requests = 0;
  await page.route("**/models/yolo11n-seg/yolo11n-seg.onnx", async route => {
    requests++;
    await route.fulfill({ status: 200, contentType: "application/octet-stream", body: Buffer.alloc(1195) });
  });
  await page.goto("/");
  const result = await page.evaluate(async () => {
    const key = new URL("/models/yolo11n-seg/yolo11n-seg.onnx", location.origin);
    key.searchParams.set("maskforge-model-version", "v1");
    const cache = await caches.open("maskforge-model-assets-v1");
    await cache.put(key.toString(), new Response(new Uint8Array(1195)));
    const { loadModelAssetBuffer } = await import("/src/features/models/modelAssetManager.ts");
    const diagnostics = [];
    let message = "";
    try {
      await loadModelAssetBuffer("yolo11n-seg", "yolo11n-seg.onnx", {
        onDiagnostic: (event, details) => diagnostics.push({ event, details }),
      });
    } catch (error) { message = error instanceof Error ? error.message : String(error); }
    return {
      message,
      diagnostics,
      cached: Boolean(await cache.match(key.toString())),
    };
  });
  expect(result.message).toContain("expected 12201113 bytes");
  expect(result.diagnostics.some(item => item.event === "asset-cache-invalidated")).toBe(true);
  expect(result.cached).toBe(false);
  expect(requests).toBe(1);
});

test("SAM 3 ignores a local SPA fallback and can fetch its published tokenizer asset", async ({ page }) => {
  await page.goto("/");
  const result = await page.evaluate(async () => {
    const { resolveSam3AssetUrls } = await import("/src/features/models/sam3Assets.ts");
    const resolved = await resolveSam3AssetUrls();
    const urls = resolved.urls;
    const tokenizerUrl = urls["bpe_simple_vocab_16e6.txt.gz"][0];
    const response = await fetch(tokenizerUrl, { mode: "cors", cache: "no-store" });
    if (!response.ok) throw new Error("SAM 3 tokenizer request failed with HTTP " + response.status + " at " + tokenizerUrl);
    const bytes = await response.arrayBuffer();
    const tokenizerText = await new Response(
      new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")),
    ).text();
    const { stripTokenizerHeader } = await import("/src/features/models/sam3Tokenizer.ts");
    const mergeText = stripTokenizerHeader(tokenizerText);
    if (!mergeText) throw new Error("SAM 3 tokenizer header was not accepted by the browser parser");
    const mergePairs = mergeText.trim().split(/\\s+/).length / 2;
    const modelPartUrls = Object.entries(urls)
      .filter(([name]) => name !== "bpe_simple_vocab_16e6.txt.gz")
      .flatMap(([, parts]) => parts);
    const partChecks = await Promise.all(modelPartUrls.map(async url => {
      const head = await fetch(url, { method: "HEAD", mode: "cors", cache: "no-store" });
      return { url, status: head.status, ok: head.ok };
    }));
    const failedParts = partChecks.filter(item => !item.ok);
    if (failedParts.length) {
      throw new Error("SAM 3 model chunk endpoint checks failed: " + failedParts.map(item => item.status + " " + item.url).join("; "));
    }
    return {
      manifestResolved: Object.keys(urls).length === 4,
      chunkSizesValid: Object.entries(resolved.expectedBytes).every(([name, sizes]) =>
        sizes.length === urls[name].length && sizes.every(size => Number.isSafeInteger(size) && size > 0)),
      tokenizerUrl,
      tokenizerBytes: bytes.byteLength,
      tokenizerContentType: response.headers.get("content-type"),
      tokenizerHeaderAccepted: Boolean(mergeText),
      tokenizerMergePairs: mergePairs,
      checkedModelParts: partChecks.length,
    };
  });

  expect(result.manifestResolved).toBe(true);
  expect(result.chunkSizesValid).toBe(true);
  expect(result.tokenizerUrl).toContain("raw.githubusercontent.com/dasdebjeet/maskforge/sam3-assets/");
  expect(result.tokenizerBytes).toBeGreaterThan(1_000_000);
  expect(result.tokenizerHeaderAccepted).toBe(true);
  expect(result.tokenizerMergePairs).toBeGreaterThan(1_000);
  expect(result.checkedModelParts).toBeGreaterThanOrEqual(3);
});
