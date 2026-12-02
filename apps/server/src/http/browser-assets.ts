import { createHash } from 'node:crypto'
import { readFile, realpath } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { v } from '@oxog/vld'
import { bundleIntegritySchema, WfError } from '@wrongform/kernel'
import type { SharedModule } from './import-map.js'
import { javascriptResponse, prepareJavaScript } from './javascript-response.js'
import type { HttpRoute } from './route.js'

const fileName = v.string().regex(/^[a-zA-Z0-9_-]+\.js$/)
const manifestSchema = v.strictObject({
  version: v.literal(1),
  entries: v.record(v.string().min(1), fileName),
  integrity: v.record(fileName, bundleIntegritySchema),
}).refine(({ entries, integrity }) => {
  const files = Object.values(entries)
  return files.length > 0 && files.every(file => Object.hasOwn(integrity, file))
}, 'Every browser entry must reference a file with integrity metadata.')

export interface BrowserAssets {
  readonly route: HttpRoute
  readonly modules: Readonly<Record<string, SharedModule>>
  readonly integrity: Readonly<Record<string, string>>
}

async function readReleaseFile(root: string, filename: string): Promise<Buffer<ArrayBuffer>> {
  const file = await realpath(join(root, filename))
  if (dirname(file) !== root) throw new Error('Browser asset is outside its release directory')
  return readFile(file)
}

export async function loadBrowserAssets(directory: string): Promise<BrowserAssets> {
  try {
    const root = await realpath(directory)
    const manifestBytes = await readReleaseFile(root, 'manifest.json')
    const manifest = manifestSchema.parse(JSON.parse(manifestBytes.toString('utf8')))
    const digest = createHash('sha256').update(manifestBytes).digest('hex')
    const prefix = `/_modules/${digest}/`
    const files = new Map(await Promise.all(Object.entries(manifest.integrity).map(async ([file, integrity]) => {
      const bytes = await readReleaseFile(root, file)
      if (`sha256-${createHash('sha256').update(bytes).digest('base64')}` !== integrity) {
        throw new Error(`Browser asset integrity mismatch for ${file}`)
      }
      return [file, { asset: prepareJavaScript(bytes), url: prefix + file, integrity }] as const
    })))
    const modules = Object.fromEntries(Object.entries(manifest.entries).map(([specifier, file]) => {
      const asset = files.get(file)
      if (!asset) throw new Error('Browser entry is missing its verified file')
      return [specifier, { url: asset.url, integrity: asset.integrity }]
    }))
    const route: HttpRoute = {
      method: 'get', path: '/_modules/{digest}/{file}', operationId: 'getSharedBrowserModule',
      summary: 'Get a shared browser module',
      parameters: ['digest', 'file'].map(name => ({ name, in: 'path', required: true, schema: v.string() })),
      responses: { 200: { description: 'The verified JavaScript module' } },
      handler({ request, params }) {
        const url = new URL(request.url)
        const asset = files.get(params.file ?? '')
        if (!asset || url.pathname !== asset.url || url.search) {
          throw new WfError('http.module.not_found', 'The requested browser module was not found')
        }
        return javascriptResponse(request, asset.asset)
      },
    }
    return {
      route,
      modules,
      integrity: Object.fromEntries([...files.values()].map(({ url, integrity }) => [url, integrity])),
    }
  } catch (error) {
    throw new WfError('http.invalid_browser_assets', 'Could not load the shared browser distribution', undefined, error)
  }
}
