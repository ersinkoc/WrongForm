export function javascriptResponse(bytes: Uint8Array<ArrayBuffer>, cacheControl = 'public, max-age=31536000, immutable'): Response {
  return new Response(bytes, { headers: {
    'Content-Type': 'text/javascript; charset=utf-8',
    'Content-Length': String(bytes.byteLength),
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': cacheControl,
  } })
}
