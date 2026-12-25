import { createHash } from 'node:crypto'
import { html } from 'hono/html'
import type { ClientImportMap } from './import-map.js'
import type { StaticFile } from './static-web-files.js'

const entryScript = /<script type="module" crossorigin src="(\/_runtime\/assets\/[\w-]+\.js)"><\/script>/gu
const preloadTag = /<link rel="modulepreload" crossorigin href="(\/_runtime\/assets\/[\w-]+\.js)">/gu
const shimAsset = /^assets\/es-module-shims-[\w-]+\.js$/u

const startRuntime = `{
  const boot = document.currentScript;
  const showError = () => {
    const root = document.getElementById('wf-root');
    if (!root) return;
    const tr = document.documentElement.lang.toLowerCase().split('-')[0] === 'tr';
    const message = document.createElement('p');
    message.setAttribute('role', 'alert');
    message.textContent = tr ? 'Sayfa yüklenemedi.' : 'The page could not load.';
    const action = document.createElement('button');
    action.type = 'button';
    action.textContent = tr ? 'Yeniden yükle' : 'Reload page';
    action.addEventListener('click', () => location.reload());
    const fallback = document.createElement('div');
    fallback.className = 'wf-opening-status';
    fallback.append(message, action);
    root.replaceChildren(fallback);
  };
  const timeout = setTimeout(() => {
    boot.dataset.runtimeTimedOut = 'true';
    showError();
  }, 25000);
  const ready = () => {
    clearTimeout(timeout);
    boot.dataset.runtimeStage = 'ready';
  };
  const fail = stage => {
    clearTimeout(timeout);
    boot.dataset.runtimeStage = stage;
    showError();
  };
  if (HTMLScriptElement.supports?.('importmap')) {
    boot.dataset.runtimePath = 'native';
    boot.dataset.runtimeStage = 'entry-loading';
    const entry = document.createElement('script');
    entry.type = 'module';
    entry.integrity = boot.dataset.entryIntegrity;
    entry.crossOrigin = 'anonymous';
    entry.nonce = boot.nonce;
    entry.src = boot.dataset.entry;
    entry.addEventListener('load', ready, { once: true });
    entry.addEventListener('error', () => fail('module-error'), { once: true });
    document.body.append(entry);
  } else {
    boot.dataset.runtimePath = 'shim';
    boot.dataset.runtimeStage = 'shim-loading';
    window.esmsInitOptions = {
      shimMode: true,
      enforceIntegrity: true,
      noLoadEventRetriggers: true,
      nonce: boot.nonce,
      fetch: (url, options) => {
        if (boot.dataset.runtimeStage === 'shim-starting') boot.dataset.runtimeStage = 'shim-fetching';
        return fetch(url, { ...options, mode: 'same-origin', redirect: 'error' });
      }
    };
    const shim = document.createElement('script');
    shim.src = boot.dataset.shim;
    shim.integrity = boot.dataset.shimIntegrity;
    shim.crossOrigin = 'anonymous';
    shim.nonce = boot.nonce;
    shim.addEventListener('error', () => fail('shim-error'), { once: true });
    shim.addEventListener('load', () => {
      const load = window.importShim;
      if (typeof load?.addImportMap !== 'function') {
        fail('shim-error');
        return;
      }
      try {
        const map = JSON.parse(document.getElementById('wf-runtime-import-map').textContent);
        if (!boot.dataset.entryIntegrity || map.integrity?.[boot.dataset.entry] !== boot.dataset.entryIntegrity) {
          fail('map-error');
          return;
        }
        load.addImportMap(map);
      } catch {
        fail('map-error');
        return;
      }
      boot.dataset.runtimeStage = 'shim-starting';
      load(boot.dataset.entry).then(ready, () => fail('module-error'));
    }, { once: true });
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
    // Browsers drop a preload whose integrity differs from the import map and request the file again.
    template: template.replace(entryTag, '').replace(preloadTag, (tag, url: string) =>
      assetIntegrity[url] ? tag.replace('>', ` integrity="${assetIntegrity[url]}">`) : tag),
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
