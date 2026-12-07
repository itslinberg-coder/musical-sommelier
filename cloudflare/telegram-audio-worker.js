const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "Range, If-None-Match, If-Modified-Since",
  "Access-Control-Expose-Headers": "Accept-Ranges, Content-Length, Content-Range, Content-Type, ETag",
};

function response(body, status, extra = {}) {
  return new Response(body, {
    status,
    headers: { ...CORS_HEADERS, ...extra },
  });
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { headers: CORS_HEADERS });
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      return response("Method not allowed.", 405);
    }

    const fileId = new URL(request.url).searchParams.get("file_id");
    if (!fileId || fileId.length > 512) {
      return response("Missing or invalid file_id.", 400);
    }
    if (!env.TELEGRAM_BOT_TOKEN) {
      return response("Telegram storage is not configured.", 500);
    }

    try {
      const metaResponse = await fetch(
        `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/getFile`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ file_id: fileId }),
        },
      );
      const meta = await metaResponse.json().catch(() => ({}));
      const filePath = meta?.result?.file_path;
      if (!metaResponse.ok || meta?.ok !== true || typeof filePath !== "string") {
        return response("Telegram file was not found.", 404);
      }

      const upstreamHeaders = new Headers();
      const range = request.headers.get("Range");
      if (range) upstreamHeaders.set("Range", range);

      const upstream = await fetch(
        `https://api.telegram.org/file/bot${env.TELEGRAM_BOT_TOKEN}/${filePath}`,
        {
          method: request.method,
          headers: upstreamHeaders,
        },
      );
      if (!upstream.ok && upstream.status !== 206) {
        return response("Unable to retrieve audio from Telegram.", upstream.status);
      }

      const headers = new Headers(CORS_HEADERS);
      headers.set("Content-Type", upstream.headers.get("Content-Type") || "application/octet-stream");
      headers.set("Accept-Ranges", upstream.headers.get("Accept-Ranges") || "bytes");
      headers.set("Cache-Control", "public, max-age=300");
      for (const name of ["Content-Length", "Content-Range", "ETag", "Last-Modified"]) {
        const value = upstream.headers.get(name);
        if (value) headers.set(name, value);
      }

      return new Response(request.method === "HEAD" ? null : upstream.body, {
        status: upstream.status,
        headers,
      });
    } catch (error) {
      console.error("telegram-audio worker error:", error);
      return response("Audio delivery failed.", 502);
    }
  },
};
