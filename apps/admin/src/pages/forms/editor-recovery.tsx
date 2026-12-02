import { Button, Card } from '@wrongform/ui'
import { Component } from 'react'
import type { ReactNode } from 'react'
import { useMessages } from '../../i18n.js'
import { formDetailsPath, formsPath } from '../../router.js'

export function EditorRecovery({ formId }: { readonly formId?: string }) {
  const { t } = useMessages()
  return <main className="mx-auto grid min-h-dvh max-w-lg content-center px-4 py-8 sm:px-6">
    <Card className="grid gap-4">
      <div role="alert" className="grid gap-2">
        <h1 className="m-0 text-xl font-semibold">{t('builder.recoveryTitle')}</h1>
        <p className="m-0 text-sm text-(--wf-color-muted)">{t('builder.recoveryDetails')}</p>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <Button onClick={() => window.location.reload()}>{t('builder.reopen')}</Button>
        <a href={formId ? formDetailsPath(formId) : formsPath}>{t(formId ? 'builder.back' : 'forms.back')}</a>
      </div>
    </Card>
  </main>
}

interface EditorBoundaryProps {
  readonly children: ReactNode
  readonly formId?: string
}

export class EditorBoundary extends Component<EditorBoundaryProps, { failed: boolean }> {
  override state = { failed: false }

  static getDerivedStateFromError() { return { failed: true } }

  override render() {
    const { children, formId } = this.props
    return this.state.failed ? <EditorRecovery {...(formId && { formId })} /> : children
  }
}
