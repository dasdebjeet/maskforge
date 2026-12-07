# SAM 3 streaming asset proxy

SAM 3 browser inference needs multi-hundred-megabyte ONNX files. GitHub Release
downloads are not readable cross-origin from GitHub Pages, and mirroring the
complete model set into the Pages site would be unnecessarily large. This
Cloudflare Worker streams the pinned MaskForge Release assets and adds explicit
CORS headers without buffering model files in memory.

## One-time Cloudflare setup

Create a Cloudflare API token with permission to edit/deploy Workers for the
target account. Find the Cloudflare Account ID in the account dashboard.

In GitHub, open **Settings → Secrets and variables → Actions → Secrets** and
add these repository secrets:

- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`

No Wrangler installation, terminal login, or manual Pages variable setup is
required after these two secrets are saved.

## Deploy from GitHub Actions

1. Open the repository's **Actions** tab.
2. Select **Deploy SAM 3 Asset Proxy**.
3. Choose **Run workflow**, branch `development`, then confirm.
4. The workflow deploys the Worker, discovers its `workers.dev` URL, updates
   the repository variable `SAM3_ASSET_BASE_URL`, and triggers the development
   GitHub Pages deployment.

The default allowed origins are the MaskForge GitHub Pages origin and
`http://localhost:5173`. If either origin changes, update
`ALLOWED_ORIGINS` in `wrangler.toml` and redeploy.

## Verify streaming and CORS

After the workflow completes, check the Worker deployment URL in the workflow
log and verify these requests from the deployed preview:

- Tokenizer: HTTP 200 with
  `Access-Control-Allow-Origin: https://dasdebjeet.github.io`.
- Encoder range request: HTTP 206 with a `Content-Range` header.

The Worker forwards range requests and streams upstream response bodies. It
does not use the Workers Cache API, whose per-object limit is smaller than the
large SAM 3 encoders.

## Runtime configuration

The Pages workflow reads the repository variable `SAM3_ASSET_BASE_URL` at
build time. The deployment workflow maintains this variable automatically.
If it is not configured, SAM 3 reports a clear setup error rather than
attempting the known-broken direct GitHub Release browser download. SAM 2.1
and YOLO delivery are unchanged.
