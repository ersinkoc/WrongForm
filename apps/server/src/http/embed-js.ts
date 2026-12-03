import { readFile } from 'node:fs/promises'
import type { HttpRoute } from './route.js'
import { prepareStaticFile, serveStaticFile } from './static-web-files.js'

export async function loadEmbedScript(url = new URL('./embed-browser.js', import.meta.url)): Promise<HttpRoute> {
  const script = prepareStaticFile(await readFile(url), 'text/javascript; charset=utf-8')
  return {
    path: '/embed.js', operationId: 'getEmbedScript', method: 'get', summary: 'Load the public form web component',
    responses: { 200: { description: 'WrongForm embed script' }, 304: { description: 'Script unchanged' } },
    handler({ request }) { return serveStaticFile(request, script) },
  }
}
