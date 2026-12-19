import { WrongformApiError } from '@wrongform/sdk'
import { Button, Card } from '@wrongform/ui'
import { Component } from 'react'
import type { ReactNode } from 'react'
import { useMessages } from '../../i18n.js'
import type { Message } from '../../i18n.js'
import { formDetailsPath, formsPath } from '../../router.js'

const errorDetails = {
  files: 'builder.recoveryFiles',
  plugins: 'builder.recoveryPlugins',
  form: 'builder.recoveryForm',
  draft: 'builder.recoveryDraft',
  scripts: 'builder.recoveryScripts',
  scriptRuntime: 'builder.recoveryScriptRuntime',
  render: 'builder.recoveryRender',
} as const satisfies Record<string, Message>
type EditorStepName = keyof typeof errorDetails
const startupStepTimeoutMs = 15_000

export class EditorStartupError extends Error {
  constructor(readonly step: EditorStepName) { super(`Editor startup failed at ${step}`) }
}

export class ScriptDocumentChanged extends Error {}

export async function editorStep<T>(step: EditorStepName, load: (signal: AbortSignal) => Promise<T>, parent?: AbortSignal): Promise<T> {
  const request = new AbortController()
  let stop = () => {}
  const cancelled = new Promise<never>((_, reject) => {
    stop = () => {
      request.abort()
      reject(new EditorStartupError(step))
    }
  })
  const timer = setTimeout(stop, startupStepTimeoutMs)
  parent?.addEventListener('abort', stop, { once: true })
  try {
    return await Promise.race([cancelled, Promise.resolve().then(() => {
      parent?.throwIfAborted()
      request.signal.throwIfAborted()
      return load(request.signal)
    })])
  } catch (error) {
    if (error instanceof WrongformApiError || error instanceof ScriptDocumentChanged) throw error
    throw new EditorStartupError(step)
  } finally {
    clearTimeout(timer)
    parent?.removeEventListener('abort', stop)
  }
}

export function editorFailureMessage(error: unknown): Message {
  return errorDetails[error instanceof EditorStartupError ? error.step : 'render']
}

export function EditorRecovery({ formId, error }: { readonly formId?: string; readonly error: unknown }) {
  const { t } = useMessages()
  return <main className="mx-auto grid min-h-dvh max-w-lg content-center px-4 py-8 sm:px-6">
    <Card className="grid gap-4">
      <div role="alert" className="grid gap-2">
        <h1 className="m-0 text-xl font-semibold">{t('builder.recoveryTitle')}</h1>
        <p className="m-0 text-sm text-(--wf-color-muted)">{t(editorFailureMessage(error))}</p>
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

export class EditorBoundary extends Component<EditorBoundaryProps, { failure: { error: unknown } | null }> {
  override state: Readonly<{ failure: { error: unknown } | null }> = { failure: null }

  static getDerivedStateFromError(error: unknown) { return { failure: { error } } }

  override render() {
    const { children, formId } = this.props
    const { failure } = this.state
    return failure ? <EditorRecovery error={failure.error} {...(formId && { formId })} /> : children
  }
}
