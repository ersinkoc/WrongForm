import { prepareStaticFile, serveStaticFile } from './static-web-files.js'
import type { StaticFile } from './static-web-files.js'

export function prepareJavaScript(bytes: Uint8Array<ArrayBuffer>): StaticFile {
  return prepareStaticFile(bytes, 'text/javascript; charset=utf-8')
}

export function javascriptResponse(request: Request, file: StaticFile, cacheControl = 'public, max-age=31536000, immutable'): Response {
  const response = serveStaticFile(request, file, cacheControl)
  response.headers.set('X-Content-Type-Options', 'nosniff')
  return response
}
