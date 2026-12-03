import { WrongformApiError } from '@wrongform/sdk'
import type { FormMetadata, FormThemeOptions, Revision } from '@wrongform/sdk'
import { Button, Dialog, Field, Select } from '@wrongform/ui'
import { useCallback, useState } from 'react'
import { RequestError, useAction, useApi, useResource, useTenantPermissions } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { Link, themesPath } from '../../router.js'

const defaultTheme = 'organization-default'

export function FormThemePicker({ record, onChange, reload }: {
  readonly record: Revision<FormMetadata>
  readonly onChange: (record: Revision<FormMetadata>) => void
  readonly reload: () => void
}) {
  const { t } = useMessages()
  const [open, setOpen] = useState(false)
  const [saved, setSaved] = useState(false)
  return <Dialog.Root open={open} onOpenChange={value => {
    setOpen(value)
    if (value) setSaved(false)
  }}>
    <Dialog.Trigger asChild><Button variant="secondary">{t('themes.formTheme')}</Button></Dialog.Trigger>
    {open && <ThemeDialog record={record} reload={reload} onSave={next => {
      onChange(next)
      setOpen(false)
      setSaved(true)
    }} />}
    {saved && <span role="status" className="self-center text-sm text-(--wf-color-success)">{t('themes.assigned')}</span>}
  </Dialog.Root>
}

function ThemeDialog({ record, onSave, reload }: {
  readonly record: Revision<FormMetadata>
  readonly onSave: (record: Revision<FormMetadata>) => void
  readonly reload: () => void
}) {
  const { t } = useMessages()
  const client = useApi()
  const canManage = useTenantPermissions().includes('themes:manage')
  const [portal, setPortal] = useState<HTMLDivElement | null>(null)
  const id = record.value.id
  const query = useCallback((signal: AbortSignal) => client.formThemeOptions(id, null, signal), [client, id])
  const [list, retry] = useResource(query)
  return <Dialog.Content className="w-full max-w-md" ref={setPortal}>
    <Dialog.Title>{t('themes.formTheme')}</Dialog.Title>
    <Dialog.Description>{t('themes.formThemeDescription')}</Dialog.Description>
    {list.kind === 'loading' && <p role="status">{t('app.loading')}</p>}
    {list.kind === 'error' && <div className="grid justify-items-start gap-2"><RequestError error={list.error} />
      <Button variant="secondary" onClick={retry}>{t('app.retry')}</Button></div>}
    {list.kind === 'ready' && <ThemeChoice record={record} initial={list.value} onSave={onSave} reload={reload} portal={portal} />}
    {canManage && <Link href={themesPath} className="mt-4 inline-block text-sm">{t('themes.manage')}</Link>}
  </Dialog.Content>
}

function ThemeChoice({ record, initial, portal, onSave, reload }: {
  readonly record: Revision<FormMetadata>
  readonly initial: FormThemeOptions
  readonly portal: HTMLDivElement | null
  readonly onSave: (record: Revision<FormMetadata>) => void
  readonly reload: () => void
}) {
  const { t } = useMessages()
  const client = useApi()
  const [items, setItems] = useState(initial.items)
  const [cursor, setCursor] = useState(initial.nextCursor)
  const start = record.value.themeId ?? defaultTheme
  const [value, setValue] = useState(start)
  const { busy, error, run } = useAction()
  const stale = error instanceof WrongformApiError && error.code === 'conflict.stale'
  const options = [{ value: defaultTheme, label: t('themes.organizationDefault') }, ...items.map(item => ({ value: item.id, label: item.name }))]
  const existing = initial.selected
  if (existing && !items.some(item => item.id === existing.id)) {
    options.push({ value: existing.id, label: existing.archived ? t('themes.archivedChoice', { name: existing.name }) : existing.name })
  }
  return <form className="mt-4 grid min-w-0 gap-4" aria-busy={busy} onSubmit={event => {
    event.preventDefault()
    if (!busy && !stale && value !== start) {
      void run(async () => onSave(await client.assignFormTheme(record.value.id, value === defaultTheme ? null : value, record.etag)))
    }
  }}>
    <Field label={t('themes.themeChoice')}>{control => <Select value={value}
      options={options} disabled={busy || stale} triggerProps={control} onValueChange={setValue}
      {...(portal && { portalContainer: portal })} />}</Field>
    <RequestError error={error} />
    {cursor && <Button variant="ghost" className="justify-self-start" disabled={busy} onClick={() => void run(async () => {
      const { items, nextCursor } = await client.formThemeOptions(record.value.id, cursor)
      setItems(previous => [...previous, ...items])
      setCursor(nextCursor)
    })}>{t('themes.more')}</Button>}
    <div className="flex flex-wrap justify-end gap-2">
      <Dialog.Close asChild><Button variant="secondary" disabled={busy}>{t('settings.cancel')}</Button></Dialog.Close>
      {stale ? <Button disabled={busy} onClick={reload}>{t('settings.reload')}</Button>
        : <Button type="submit" disabled={busy || value === start}>{t('settings.save')}</Button>}
    </div>
  </form>
}
