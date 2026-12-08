import { Card } from '@wrongform/ui'
import '@wrongform/renderer/styles.css'
import { useActiveTenantId } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { formResponseEditPattern, formResponsePath, matchPath, useRoute } from '../../router.js'
import { ResponseValues } from './response-values.js'

export default function FormResponseEdit() {
  const { t } = useMessages()
  const { pathname } = useRoute()
  const tenantId = useActiveTenantId()
  const matched = matchPath(formResponseEditPattern, pathname)
  const { formId, responseId } = matched ?? {}
  if (!formId || !responseId || !tenantId) return null
  const back = formResponsePath(formId, responseId)
  return <main className="min-h-dvh bg-(--wf-color-background)">
    <header className="border-b border-(--wf-color-border) bg-(--wf-color-surface)">
      <div className="mx-auto max-w-5xl px-4 py-4 sm:px-8">
        <a className="text-sm font-semibold" href={back}>{t('inbox.backToResponse')}</a>
      </div>
    </header>
    <section className="mx-auto max-w-3xl px-4 py-8 sm:px-8 sm:py-12" aria-labelledby="response-editor-title">
      <h1 id="response-editor-title" className="mb-6 text-3xl font-semibold tracking-tight">{t('inbox.editResponseValues')}</h1>
      <Card className="p-4 sm:p-8">
        <ResponseValues key={`${tenantId}/${responseId}`} id={responseId} documentScope={{ formId, tenantId }}
          onSaved={() => window.location.assign(back)} />
      </Card>
    </section>
  </main>
}
