import type { FormStatus } from '@wrongform/sdk'
import { Badge } from '@wrongform/ui'
import { useMessages } from '../../i18n.js'
import type { Message } from '../../i18n.js'

export const statusLabels = {
  draft: 'forms.draft', published: 'forms.published', closed: 'forms.closed', archived: 'forms.archived',
} as const satisfies Readonly<Record<FormStatus, Message>>

export function FormStatusBadge({ status }: { readonly status: FormStatus }) {
  const { t } = useMessages()
  return <Badge tone={status === 'published' ? 'success' : 'neutral'}>{t(statusLabels[status])}</Badge>
}
