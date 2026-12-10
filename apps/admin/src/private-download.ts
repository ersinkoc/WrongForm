import { WrongformApiError } from '@wrongform/sdk'
import { fetchAdmin } from './admin-session.js'

export async function downloadPrivateContent(path: string, tenantId: string | null) {
  if (!tenantId) throw new WrongformApiError(403, 'auth.forbidden')
  const url = path + '?' + new URLSearchParams({ tenant: tenantId })
  const response = await fetchAdmin(url, { method: 'HEAD', headers: { 'X-WF-Tenant': tenantId },
    credentials: 'same-origin', cache: 'no-store', redirect: 'error' })
  if (!response.ok) throw new WrongformApiError(response.status, response.status === 404 ? 'file.not_found' : 'http.failed')
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = ''
  anchor.rel = 'noopener noreferrer'
  document.body.append(anchor)
  try { anchor.click() } finally { anchor.remove() }
}
