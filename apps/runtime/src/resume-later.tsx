import type { FormViewProps } from '@wrongform/renderer'
import { createRespondentClient, WrongformApiError } from '@wrongform/sdk/respondent'
import { Button, Dialog, Field, Input } from '@wrongform/ui'
import { useActionState, useEffect, useId, useRef, useState } from 'react'
import type { DraftSession } from './draft-runtime.js'

interface ResumeLaterProps {
  readonly session: DraftSession
  readonly t: FormViewProps['t']
  readonly save: () => Promise<boolean>
}

type SendResult = 'sent' | 'saveFailed' | 'unavailable' | 'rateLimited' | 'failed'

function ResumeEmailForm({ session, t, save }: ResumeLaterProps) {
  const id = useId()
  const [email, setEmail] = useState('')
  const done = useRef<HTMLButtonElement>(null)
  const [result, send, pending] = useActionState<SendResult | null, FormData>(async (_previous, data) => {
    const address = data.get('email')
    if (typeof address !== 'string') return 'failed'
    try {
      if (!await save()) return 'saveFailed'
      await createRespondentClient().sendResumeLink(session.id, session.token, address)
      return 'sent'
    } catch (error) {
      if (error instanceof WrongformApiError && error.status === 503) return 'unavailable'
      if (error instanceof WrongformApiError && error.status === 429) return 'rateLimited'
      return 'failed'
    }
  }, null)

  useEffect(() => { if (result === 'sent') done.current?.focus() }, [result])

  if (result === 'sent') return <div className="grid gap-4">
    <p role="status" className="m-0 text-sm">{t('resumeLater.sent')}</p>
    <Dialog.Close asChild><Button ref={done} className="justify-self-end">{t('resumeLater.done')}</Button></Dialog.Close>
  </div>

  return <form action={send} aria-busy={pending} className="grid gap-4">
    <Field id={id} label={t('resumeLater.email')} required>
      {control => <Input {...control} id={id} name="email" type="email" autoComplete="email" required maxLength={254} disabled={pending}
        value={email} onChange={event => { setEmail(event.currentTarget.value) }} />}
    </Field>
    {result && !pending && <p role="alert" className="m-0 text-sm text-(--wf-color-danger)">{t('resumeLater.' + result)}</p>}
    <Button type="submit" className="justify-self-end" disabled={pending}>
      {t(pending ? 'resumeLater.sending' : 'resumeLater.send')}
    </Button>
  </form>
}

export function ResumeLater(props: ResumeLaterProps) {
  const { t } = props
  return <Dialog.Root>
    <Dialog.Trigger asChild><Button className="ms-auto" variant="secondary">{t('resumeLater.open')}</Button></Dialog.Trigger>
    <Dialog.Content className="grid gap-4">
      <div>
        <Dialog.Title>{t('resumeLater.title')}</Dialog.Title>
        <Dialog.Description>{t('resumeLater.description')}</Dialog.Description>
      </div>
      <ResumeEmailForm {...props} />
    </Dialog.Content>
  </Dialog.Root>
}
