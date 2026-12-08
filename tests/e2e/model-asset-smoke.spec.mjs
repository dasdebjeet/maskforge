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

test("SAM 3 ignores a local SPA fallback and can fetch its published tokenizer asset", async ({ page }) => {
  await page.goto("/");
  const result = await page.evaluate(async () => {
    const { resolveSam3AssetUrls } = await import("/src/features/models/sam3Assets.ts");
    const urls = await resolveSam3AssetUrls();
    const tokenizerUrl = urls["bpe_simple_vocab_16e6.txt.gz"][0];
    const response = await fetch(tokenizerUrl, { mode: "cors", cache: "no-store" });
    if (!response.ok) throw new Error("SAM 3 tokenizer request failed with HTTP " + response.status + " at " + tokenizerUrl);
    const bytes = await response.arrayBuffer();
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
      tokenizerUrl,
      tokenizerBytes: bytes.byteLength,
      tokenizerContentType: response.headers.get("content-type"),
      checkedModelParts: partChecks.length,
    };
  });

  expect(result.manifestResolved).toBe(true);
  expect(result.tokenizerUrl).toContain("raw.githubusercontent.com/dasdebjeet/maskforge/sam3-assets/");
  expect(result.tokenizerBytes).toBeGreaterThan(1_000_000);\n  expect(result.checkedModelParts).toBeGreaterThanOrEqual(3);
});
