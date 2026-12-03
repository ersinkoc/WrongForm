import { getNonce } from 'get-nonce'

/** Mount server-validated form CSS for the lifetime of the rendered theme. */
export function installScopedThemeCss(css: string, ownerDocument: Document): () => void {
  const style = ownerDocument.createElement('style')
  const nonce = getNonce()
  if (nonce) style.nonce = nonce
  style.setAttribute('data-wf-form-css', '')
  style.textContent = css
  ownerDocument.head.append(style)
  return () => style.remove()
}
