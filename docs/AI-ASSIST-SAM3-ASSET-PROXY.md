# SAM 3 chunked model assets

SAM 3 browser inference uses multi-hundred-megabyte ONNX files. GitHub Release
browser download URLs are not CORS-readable from the GitHub Pages application,
and the complete model set is too large to mirror into the Pages site.

MaskForge publishes the required files to a dedicated `sam3-assets` branch.
GitHub Actions downloads the pinned MaskForge Release, splits the two large
ONNX files into 90 MiB chunks, and force-publishes a clean snapshot to that
branch. The application reads the chunk manifest and fetches the parts from
`raw.githubusercontent.com`, then reconstructs each ONNX file as a Blob URL
before creating its ONNX Runtime Web session.

## Asset pipeline

1. Source assets come from the pinned MaskForge Release
   `sam3-onnx-v0.7.0`.
2. The image encoder and language encoder are split into chunks below GitHub's
   100 MB per-file Git blob limit.
3. The decoder and tokenizer are published as single files.
4. A generated `manifest.json` records each asset's ordered chunk list and
   original byte size.
5. The browser fetches chunks sequentially, caches individual parts where
   browser quota permits, and assembles the ONNX file.

The assets branch is intentionally separate from `development`, `main`, and
`gh-pages`. The large model payload therefore does not inflate GitHub Pages
deployments or the normal application checkout.

## Publish

The **Publish SAM 3 Chunked Model Assets** workflow runs on changes to its
workflow or the model manifest on `development`, and can also be started
manually from GitHub Actions. It requires the repository's standard
`GITHUB_TOKEN` with Contents: write permission; no Cloudflare account,
external proxy, or additional secret is needed.

## Verify

After the workflow succeeds, verify that these public files return HTTP 200:

- `https://raw.githubusercontent.com/dasdebjeet/maskforge/sam3-assets/manifest.json`
- `https://raw.githubusercontent.com/dasdebjeet/maskforge/sam3-assets/sam3_image_encoder_fused_fp16.onnx.part-000`
- `https://raw.githubusercontent.com/dasdebjeet/maskforge/sam3-assets/sam3_language_encoder_fp16.onnx.part-000`

The workflow checks that no published file reaches 100 MB. Browser validation
must still confirm CORS access, successful reconstruction, ONNX session
creation, and SAM 3 inference. The original release remains the canonical
source; the assets branch is a delivery mirror.
