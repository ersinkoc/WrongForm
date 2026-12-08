import { AlertDialog, Button } from '@wrongform/ui'
import { useMessages } from '../../../i18n.js'

export function ActivateScriptVersion({ version, activate, disabled }: {
  readonly version: number
  readonly activate: (version: number) => void
  readonly disabled: boolean
}) {
  const { t } = useMessages()
  return <AlertDialog.Root>
    <AlertDialog.Trigger asChild><Button disabled={disabled} variant="secondary">{t('scripts.activateVersion', { number: version })}</Button></AlertDialog.Trigger>
    <AlertDialog.Content className="grid gap-4" portalContainer={document.body}>
      <AlertDialog.Title>{t('scripts.confirmActivation', { number: version })}</AlertDialog.Title>
      <AlertDialog.Description>{t('scripts.activationDescription')}</AlertDialog.Description>
      <footer className="flex flex-wrap justify-end gap-2">
        <AlertDialog.Cancel asChild><Button variant="secondary">{t('settings.cancel')}</Button></AlertDialog.Cancel>
        <AlertDialog.Action asChild><Button onClick={() => activate(version)}>{t('scripts.activate')}</Button></AlertDialog.Action>
      </footer>
    </AlertDialog.Content>
  </AlertDialog.Root>
}
