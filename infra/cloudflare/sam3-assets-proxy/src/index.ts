export interface Env {
  /** Comma-separated browser origins permitted to read model assets. */
  ALLOWED_ORIGINS?: string;
}

const RELEASE_BASE =
  "https://github.com/dasdebjeet/maskforge/releases/download/sam3-onnx-v0.7.0";

const ALLOWED_ASSETS = new Set([
  "sam3_image_encoder_fused_fp16.onnx",
  "sam3_language_encoder_fp16.onnx",
  "sam3_decoder_fp16.onnx",
  "bpe_simple_vocab_16e6.txt.gz",
]);

function corsHeaders(origin: string | null, allowedOrigins: Set<string>): Headers {
  const headers = new Headers({
    "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
    "Access-Control-Allow-Headers": "Range, If-Range, If-None-Match",
    "Access-Control-Expose-Headers": "Accept-Ranges, Content-Length, Content-Range, ETag, Last-Modified",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  });
  if (origin && allowedOrigins.has(origin)) headers.set("Access-Control-Allow-Origin", origin);
  return headers;
}

function jsonError(status: number, message: string, cors: Headers): Response {
  const headers = new Headers(cors);
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  return new Response(JSON.stringify({ error: message }), { status, headers });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const origin = request.headers.get("Origin");
    const allowedOrigins = new Set(
      (env.ALLOWED_ORIGINS ?? "https://dasdebjeet.github.io,http://localhost:5173")
        .split(",").map(value => value.trim()).filter(Boolean),
    );
    const cors = corsHeaders(origin, allowedOrigins);

    if (origin && !allowedOrigins.has(origin)) {
      return jsonError(403, "Origin is not allowed to access MaskForge model assets.", cors);
    }
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (request.method !== "GET" && request.method !== "HEAD") {
      return jsonError(405, "Only GET, HEAD, and OPTIONS are supported.", cors);
    }

    const pathname = new URL(request.url).pathname;
    const prefix = "/sam3/";
    if (!pathname.startsWith(prefix)) return jsonError(404, "Unknown asset route.", cors);
    const assetName = pathname.slice(prefix.length);
    if (!ALLOWED_ASSETS.has(assetName)) return jsonError(404, "Unknown SAM 3 asset.", cors);

    const upstreamHeaders = new Headers();
    for (const name of ["Range", "If-Range", "If-None-Match"]) {
      const value = request.headers.get(name);
      if (value) upstreamHeaders.set(name, value);
    }

    let upstream: Response;
    try {
      upstream = await fetch(`${RELEASE_BASE}/${encodeURIComponent(assetName)}`, {
        method: request.method,
        headers: upstreamHeaders,
        redirect: "follow",
      });
    } catch {
      return jsonError(502, "Could not retrieve the pinned SAM 3 asset from the MaskForge GitHub Release.", cors);
    }

    const headers = new Headers(cors);
    for (const name of ["Accept-Ranges", "Content-Length", "Content-Range", "Content-Type", "ETag", "Last-Modified"]) {
      const value = upstream.headers.get(name);
      if (value) headers.set(name, value);
    }
    headers.set("Cache-Control", "public, max-age=31536000, immutable");
    headers.set("X-Content-Type-Options", "nosniff");

    // Stream multi-hundred-megabyte model responses without buffering them in
    // the Worker's 128 MB isolate memory.
    return new Response(request.method === "HEAD" ? null : upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers,
    });
  },
};
