# SAM 3 streaming asset proxy

SAM 3 browser inference needs multi-hundred-megabyte ONNX files. GitHub Release
downloads are not readable cross-origin from GitHub Pages, and mirroring the
complete model set into the Pages site would be unnecessarily large. This
Worker streams the pinned MaskForge Release assets and adds explicit CORS
headers without buffering model files in memory.

## Deploy the Worker

Requirements: a Cloudflare account with Workers enabled, Node.js, and npm.

1. From this directory, run `npx wrangler login`.
2. Run `npx wrangler deploy`.
3. Copy the deployed `https://<worker-name>.<account-subdomain>.workers.dev`
   URL. The application asset base must end in `/sam3`, for example:
   `https://maskforge-sam3-assets.<account-subdomain>.workers.dev/sam3`.
4. In GitHub repository settings, add a repository variable named
   `SAM3_ASSET_BASE_URL` with that exact URL.
5. For local Vite development, set
   `VITE_SAM3_ASSET_BASE_URL=<worker-url>/sam3` in `.env.local`.

The default allowed origins are the MaskForge GitHub Pages origin and
`http://localhost:5173`. If either origin changes, update `ALLOWED_ORIGINS`
in `wrangler.toml` and redeploy.

## Verify streaming and CORS

Replace the URL below with the deployed Worker URL:

```bash
curl -i -H "Origin: https://dasdebjeet.github.io" \
  "https://<worker-host>/sam3/bpe_simple_vocab_16e6.txt.gz"

curl -i -H "Origin: https://dasdebjeet.github.io" \
  -H "Range: bytes=0-1023" \
  "https://<worker-host>/sam3/sam3_image_encoder_fused_fp16.onnx" \
  -o /dev/null
```

The tokenizer request should return HTTP 200 with
`Access-Control-Allow-Origin: https://dasdebjeet.github.io`. The range request
should return HTTP 206 with a `Content-Range` header. The Worker forwards range
requests and streams upstream response bodies. It deliberately does not use
the Workers Cache API, whose per-object limit is smaller than the large SAM 3
encoders.

## Runtime configuration

The app reads `VITE_SAM3_ASSET_BASE_URL` at build time. GitHub Pages deployment
reads the repository variable `SAM3_ASSET_BASE_URL`. If it is not configured,
SAM 3 reports a clear setup error rather than attempting the known-broken
direct GitHub Release browser download. SAM 2.1 and YOLO delivery are unchanged.
