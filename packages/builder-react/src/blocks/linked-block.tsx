import type { Node } from '@wrongform/builder-core'
import type { FormViewProps } from '@wrongform/renderer'
import { AlertDialog, Badge, Button, LayersIcon } from '@wrongform/ui'
import { useRef } from 'react'

export function LinkedBlock({ reference, detach, t }: {
  readonly reference: NonNullable<Node['blockRef']>
  readonly detach: () => void
  readonly t: FormViewProps['t']
}) {
  const section = useRef<HTMLElement>(null)
  const detaching = useRef(false)
  return <section ref={section} tabIndex={-1} aria-label={t('builder.blockReference')}
    className="grid min-w-0 gap-2 rounded-xl border border-(--wf-color-border) bg-(--wf-color-background) p-3">
    <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
      <LayersIcon width={16} height={16} aria-hidden="true" />
      <strong className="font-medium">{t('builder.blockReference')}</strong>
      <Badge>{t('builder.blockVersion', { version: reference.version })}</Badge>
      {reference.detached && <Badge>{t('builder.blockDetached')}</Badge>}
    </div>
    {!reference.detached && <AlertDialog.Root>
      <AlertDialog.Trigger asChild><Button type="button" variant="secondary" className="justify-self-start">{t('builder.blockDetach')}</Button></AlertDialog.Trigger>
      <AlertDialog.Content portalContainer={document.body}
        onCloseAutoFocus={event => {
          if (!detaching.current) return
          detaching.current = false
          event.preventDefault()
          section.current?.focus({ preventScroll: true })
        }}>
        <AlertDialog.Title>{t('builder.blockDetach')}</AlertDialog.Title>
        <AlertDialog.Description>{t('builder.blockDetachDescription')}</AlertDialog.Description>
        <footer className="flex flex-wrap justify-end gap-2">
          <AlertDialog.Cancel asChild><Button type="button" variant="secondary">{t('settings.cancel')}</Button></AlertDialog.Cancel>
          <AlertDialog.Action asChild><Button type="button" onClick={() => {
            detaching.current = true
            detach()
          }}>{t('builder.blockDetachConfirm')}</Button></AlertDialog.Action>
        </footer>
      </AlertDialog.Content>
    </AlertDialog.Root>}
  </section>
}
