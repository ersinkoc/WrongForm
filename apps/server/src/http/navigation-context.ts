import { WfError } from '@wrongform/kernel'

export function requireDocumentNavigation(headers: Headers, message: string): void {
  const mode = headers.get('sec-fetch-mode')
  const destination = headers.get('sec-fetch-dest')
  if (mode === null && destination === null && !headers.has('sec-fetch-site') && !headers.has('sec-fetch-user')) return
  if (mode !== 'navigate' || destination !== 'document') throw new WfError('auth.forbidden', message)
}
