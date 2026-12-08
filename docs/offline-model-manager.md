# Offline AI model setup

MaskForge can keep the five AI Assist model integrations and the ONNX Runtime Web execution files in the local `public/models/` directory.

## Local development

1. Open a terminal in the MaskForge repository root.
2. Start the local model manager:

   ```powershell
   npm run models:manager
   ```

3. Keep that terminal running and open the local `/annotate` route.
4. If model files are missing, the Model Setup modal appears. Choose **Download all**.
5. The modal shows the current asset download progress. Detailed per-file logs are also written to the browser console and the model-manager terminal.
6. The **Close** action only hides the modal; it does not cancel an active download.

The downloader skips existing non-empty assets that match their published size when size metadata is available. Release assets with a published SHA-256 digest are verified against that digest. SAM 3 chunk sets are checked against the chunk manifest's aggregate byte sizes.

## Model assets

- SAM 2.1 Tiny
- SAM 3
- YOLO11n-seg
- YOLO26n-seg
- YOLOE-26n-seg
- ONNX Runtime Web 1.31.1 (WebGPU and WASM support files)

Downloads require internet access. Once all required files are present, local development can load model weights and ONNX Runtime from the local project instead of fetching them from external hosts.

## Scope

The companion service binds only to `127.0.0.1` and accepts requests from the local MaskForge development origins. A GitHub Pages tab cannot write files into a user's local repository. This workflow writes to the checkout where the local companion service is running; it is not a remote Pages-to-local-filesystem bridge.
