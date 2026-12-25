import { parseEmbedMessage } from './protocol.js'

const sheet = new CSSStyleSheet()
sheet.replaceSync(`
  :host{display:block;color-scheme:light dark;font:400 1rem/1.5 system-ui,sans-serif}
  a{color:inherit;text-underline-offset:.2em}
  button{font:inherit;cursor:pointer}
  button:focus-visible,a:focus-visible{outline:2px solid Highlight;outline-offset:3px}
  .open{padding:.68rem 1rem;border:0;border-radius:.75rem;background:#3c35b9;color:white;font-weight:650}
  .inline{display:grid;gap:.5rem}
  iframe{display:block;width:100%;height:42rem;border:0;border-radius:1rem;background:Canvas}
  .inline>a{justify-self:end;font-size:.875rem}
  dialog{width:min(44rem,calc(100% - 1.5rem));max-width:none;max-height:calc(100% - 1.5rem);padding:0;
    border:1px solid color-mix(in srgb,CanvasText 23%,Canvas);border-radius:1.1rem;background:Canvas;color:CanvasText;
    box-shadow:0 20px 70px #17172a50;overflow:hidden}
  dialog::backdrop{background:#10102672}
  dialog.slider{width:min(33rem,calc(100% - 1.5rem));margin:auto .75rem .75rem auto}
  dialog iframe{height:min(41rem,calc(100dvh - 5.4rem));border-radius:0}
  header{display:flex;align-items:center;justify-content:space-between;gap:.65rem;padding:.65rem .85rem;
    border-bottom:1px solid color-mix(in srgb,CanvasText 16%,Canvas)}
  header h2{flex:1;margin:0;font-size:1rem;font-weight:650;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  header a{font-size:.875rem}
  .close{min-width:2.5rem;min-height:2.5rem;padding:0;border:0;border-radius:.6rem;
    background:color-mix(in srgb,CanvasText 8%,Canvas);color:CanvasText;font-size:1.35rem}
`)

class WrongformFormElement extends HTMLElement {
  static observedAttributes = ['src', 'mode', 'lang', 'label', 'title']

  readonly #layout = this.attachShadow({ mode: 'open' })
  #rendered?: AbortController

  connectedCallback() { this.#render() }
  disconnectedCallback() { this.#rendered?.abort() }
  attributeChangedCallback() { if (this.isConnected) this.#render() }

  #render() {
    this.#rendered?.abort()
    this.#layout.replaceChildren()
    const src = this.getAttribute('src')
    const url = src && URL.parse(src, document.baseURI)
    const parentOrigin = window.location.origin
    if (!url || !/^https?:$/u.test(url.protocol) || url.username || url.password ||
        !/^\/f\/[^/]+\/[^/]+$/u.test(url.pathname) || parentOrigin === 'null') return

    const lifetime = new AbortController()
    this.#rendered = lifetime
    const { signal } = lifetime
    this.#layout.adoptedStyleSheets = [sheet]
    const lang = this.getAttribute('lang') ?? document.documentElement.lang
    const tr = lang.toLowerCase().split('-')[0] === 'tr'
    const title = this.getAttribute('title')?.trim() || 'Form'
    const label = this.getAttribute('label')?.trim() || (tr ? 'Formu aç' : 'Open form')
    const copy = { separate: tr ? 'Yeni sekmede aç' : 'Open in new tab', close: tr ? 'Kapat' : 'Close' }
    const mode = this.getAttribute('mode')
    const inline = mode !== 'popup' && mode !== 'slider'
    if (lang) url.searchParams.set('lang', lang)
    for (const { name, value } of this.attributes) {
      const field = /^prefill-([a-z][a-z0-9_]{0,63})$/u.exec(name)?.[1]
      if (field && field !== 'lang' && value.length <= 4096) url.searchParams.set(field, value)
    }
    url.searchParams.delete('wf-embed')
    url.searchParams.delete('wf-parent')
    url.hash = ''
    const separate = document.createElement('a')
    separate.target = '_blank'
    separate.rel = 'noopener noreferrer'
    separate.textContent = copy.separate
    separate.href = url.href

    url.searchParams.set('wf-embed', '1')
    url.searchParams.set('wf-parent', parentOrigin)
    const frame = document.createElement('iframe')
    frame.title = title
    frame.referrerPolicy = 'no-referrer'
    // The browser still asks the respondent before a form can read the location.
    frame.allow = 'geolocation'
    frame.sandbox.add('allow-scripts', 'allow-same-origin', 'allow-forms')
    let dialog: HTMLDialogElement | undefined
    if (inline) {
      frame.loading = 'lazy'
      frame.src = url.href
      const section = document.createElement('div')
      section.className = 'inline'
      section.append(frame, separate)
      this.#layout.append(section)
    } else {
      const open = document.createElement('button')
      open.type = 'button'
      open.className = 'open'
      open.textContent = label
      open.setAttribute('aria-haspopup', 'dialog')
      dialog = document.createElement('dialog')
      dialog.className = mode
      dialog.setAttribute('aria-labelledby', 'form-title')
      const header = document.createElement('header')
      const heading = document.createElement('h2')
      heading.id = 'form-title'
      heading.textContent = title
      const close = document.createElement('button')
      close.type = 'button'
      close.className = 'close'
      close.textContent = '×'
      close.setAttribute('aria-label', copy.close)
      close.autofocus = true
      header.append(heading, separate, close)
      dialog.append(header, frame)
      this.#layout.append(open, dialog)
      open.addEventListener('click', () => {
        if (!frame.hasAttribute('src')) frame.src = url.href
        open.focus()
        dialog?.showModal()
      }, { signal })
      close.addEventListener('click', () => dialog?.close(), { signal })
    }

    const seenSubmissions = new Set<string>()
    window.addEventListener('message', event => {
      if (event.source !== frame.contentWindow || event.origin !== url.origin) return
      const message = parseEmbedMessage(event.data)
      if (!message) return
      switch (message.type) {
        case 'wf:resize':
          if (inline) frame.style.height = Math.min(1_800, Math.max(240, message.height)) + 'px'
          break
        case 'wf:submitted': {
          const { submissionId, number } = message
          if (seenSubmissions.has(submissionId)) return
          seenSubmissions.add(submissionId)
          this.dispatchEvent(new CustomEvent(message.type, { detail: { submissionId, number }, bubbles: true }))
          break
        }
        case 'wf:page':
          this.dispatchEvent(new CustomEvent(message.type, { detail: { pageId: message.pageId }, bubbles: true }))
          break
        case 'wf:close':
          dialog?.close()
          break
      }
    }, { signal })
  }
}

if (!customElements.get('wrongform-form')) customElements.define('wrongform-form', WrongformFormElement)
