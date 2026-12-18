import type { FormViewProps } from '@wrongform/renderer'
import { createRespondentClient, WrongformApiError } from '@wrongform/sdk/respondent'
import type { RespondentVerification, VerificationChannel } from '@wrongform/sdk'
import { Button, Dialog, Field, Input } from '@wrongform/ui'
import { useActionState, useEffect, useId, useRef, useState } from 'react'
import type { DraftSession } from './draft-runtime.js'

interface FieldVerificationProps {
  readonly inputId: string
  readonly channel: VerificationChannel
  readonly value: string
  readonly verified: boolean
  readonly session: DraftSession
  readonly t: FormViewProps['t']
  readonly onVerified: (result: RespondentVerification) => void
}

interface VerificationStep {
  readonly sent: boolean
  readonly error?: 'invalid' | 'contact' | 'unavailable' | 'rateLimited' | 'attemptsUsed' | 'failed'
}

function VerificationForm({ channel, value, session, t, onVerified }: FieldVerificationProps) {
  const id = useId()
  const codeInput = useRef<HTMLInputElement>(null)
  const [code, setCode] = useState('')
  const [step, submit, pending] = useActionState<VerificationStep, FormData>(async (previous, data) => {
    const resend = !previous.sent || data.get('resend') === 'true'
    const client = createRespondentClient()
    try {
      if (resend) {
        await client.sendVerification(session.id, session.token, channel, value)
        setCode('')
        return { sent: true }
      }
      const entered = data.get('code')
      if (typeof entered !== 'string') return { sent: true, error: 'invalid' }
      onVerified(await client.checkVerification(session.id, session.token, channel, entered))
      return { sent: true }
    } catch (error) {
      if (error instanceof WrongformApiError && error.code === 'respondent.verification_attempts_exhausted') {
        return { sent: previous.sent, error: 'attemptsUsed' }
      }
      const status = error instanceof WrongformApiError ? error.status : 0
      return { sent: previous.sent, error: status === 422 ? (resend ? 'contact' : 'invalid') :
        status === 503 ? 'unavailable' : status === 429 ? 'rateLimited' : 'failed' }
    }
  }, { sent: false })

  useEffect(() => { if (step.sent && !pending) codeInput.current?.focus() }, [step.sent, pending])

  return <form action={submit} aria-busy={pending} className="grid gap-4">
    {step.sent && <>
      <p role="status" className="m-0 text-sm">{t('verify.sent')}</p>
      <Field id={id} label={t('verify.code')} required>
        {control => <Input {...control} ref={codeInput} id={id} name="code" inputMode="numeric" autoComplete="one-time-code"
          pattern="[0-9]{6}" required disabled={pending} value={code}
          onChange={event => { setCode(event.currentTarget.value.replace(/[^0-9]/gu, '').slice(0, 6)) }} />}
      </Field>
    </>}
    {step.error && !pending && <p role="alert" className="m-0 text-sm text-(--wf-color-danger)">{t('verify.' + step.error)}</p>}
    <div className="flex flex-wrap justify-end gap-2">
      {step.sent && <Button variant="secondary" type="submit" name="resend" value="true" formNoValidate disabled={pending}>
        {t('verify.resend')}
      </Button>}
      <Button type="submit" disabled={pending}>{t(pending ? 'verify.working' : step.sent ? 'verify.confirm' : 'verify.send')}</Button>
    </div>
  </form>
}

export function FieldVerification(props: FieldVerificationProps) {
  const { inputId, channel, value, verified, t } = props
  const wasVerified = useRef(verified)
  useEffect(() => {
    const changed = verified && !wasVerified.current
    wasVerified.current = verified
    if (!changed) return
    const frame = requestAnimationFrame(() => { document.getElementById(inputId)?.focus() })
    return () => { cancelAnimationFrame(frame) }
  }, [inputId, verified])

  if (verified) return <p role="status" className="m-0 text-sm font-medium text-(--wf-color-muted)">{t('verify.done.' + channel)}</p>
  return <Dialog.Root>
    <Dialog.Trigger asChild><Button variant="secondary" className="justify-self-start" disabled={!value.trim()}>
      {t('verify.title.' + channel)}
    </Button></Dialog.Trigger>
    <Dialog.Content className="grid gap-4">
      <div>
        <Dialog.Title>{t('verify.title.' + channel)}</Dialog.Title>
        <Dialog.Description className="wrap-anywhere">{t('verify.description', { value })}</Dialog.Description>
      </div>
      <VerificationForm {...props} />
    </Dialog.Content>
  </Dialog.Root>
}
