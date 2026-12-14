import { createHash } from 'node:crypto'
import { html } from 'hono/html'
import type { ClientImportMap } from './import-map.js'
import type { StaticFile } from './static-web-files.js'

const entryScript = /<script type="module" crossorigin src="(\/_runtime\/assets\/[\w-]+\.js)"><\/script>/gu
const shimAsset = /^assets\/es-module-shims-[\w-]+\.js$/u

const startRuntime = `{
  const boot = document.currentScript;
  const entry = document.createElement('script');
  entry.src = boot.dataset.entry;
  entry.integrity = boot.dataset.entryIntegrity;
  entry.crossOrigin = 'anonymous';
  entry.nonce = boot.nonce;
  if (HTMLScriptElement.supports?.('importmap')) {
    entry.type = 'module';
    document.body.append(entry);
  } else {
    window.esmsInitOptions = {
      shimMode: true,
      enforceIntegrity: true,
      noLoadEventRetriggers: true,
      nonce: boot.nonce,
      fetch: (url, options) => fetch(url, { ...options, mode: 'same-origin', redirect: 'error' })
    };
    const map = document.createElement('script');
    map.type = 'importmap-shim';
    map.nonce = boot.nonce;
    map.textContent = document.getElementById('wf-runtime-import-map').textContent;
    entry.type = 'module-shim';
    document.body.append(map, entry);
    const shim = document.createElement('script');
    shim.src = boot.dataset.shim;
    shim.integrity = boot.dataset.shimIntegrity;
    shim.crossOrigin = 'anonymous';
    shim.nonce = boot.nonce;
    document.body.append(shim);
  }
}`

export function loadRuntimeModuleScripts(template: string, files: ReadonlyMap<string, StaticFile>) {
  const shims = [...files.keys()].filter(name => shimAsset.test(name))
  const [shim] = shims
  if (!shim) return { template, importMap: renderImportMap, start: async () => '' }
  const entries = [...template.matchAll(entryScript)]
  const [entryTag, entry] = entries[0] ?? []
  if (shims.length !== 1 || entries.length !== 1 || !entryTag || !entry || !template.includes('</body>')) {
    throw new Error('Expected one runtime entry with one compatibility loader')
  }
  const assetIntegrity = Object.fromEntries([...files].flatMap(([name, file]) =>
    /^assets\/[\w-]+\.js$/u.test(name) ? [[`/_runtime/${name}`, `sha256-${createHash('sha256').update(file.identity.bytes).digest('base64')}`] as const] : []))
  const entryIntegrity = assetIntegrity[entry]
  const shimUrl = `/_runtime/${shim}`
  const shimIntegrity = assetIntegrity[shimUrl]
  if (!entryIntegrity || !shimIntegrity) throw new Error('Expected integrity for runtime entry and compatibility loader')
  return {
    template: template.replace(entryTag, ''),
    importMap: (map: ClientImportMap, nonce: string) => renderImportMap({ ...map, integrity: { ...map.integrity, ...assetIntegrity } }, nonce),
    async start(nonce: string) {
      const tag = await html`<script nonce="${nonce}" data-entry="${entry}" data-entry-integrity="${entryIntegrity}" data-shim="${shimUrl}" data-shim-integrity="${shimIntegrity}">`
      return String(tag) + startRuntime + '</script>'
    },
  }
}

function renderImportMap(map: ClientImportMap, nonce: string) {
  const json = JSON.stringify(map).replaceAll('<', '\\u003c')
  return `<script type="importmap" nonce="${nonce}" id="wf-runtime-import-map">${json}</script>`
}
