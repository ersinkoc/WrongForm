import { useForm } from '@oxog/formkeeper/react'
import { v } from '@oxog/vld'
import { Button, CloseIcon, Dialog, Field, IconButton, Input, Select } from '@wrongform/ui'
import type { InputProps } from '@wrongform/ui'
import type { Revision } from '@wrongform/sdk'
import { useCallback, useState } from 'react'
import type { ReactNode } from 'react'
import { isStale, RequestError, useAction, useCreationKey, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { PermissionChoices } from './permissions.js'
import styles from './settings.module.css'

type Draft = Record<string, unknown>
type SettingsFormState = ReturnType<typeof useForm<Draft>>

export function SettingsForm<T>({ initial, schema, save, children, submitLabel, invalidMessage, reload }: {
  readonly initial: Draft
  readonly schema: v.Schema<T, unknown, unknown>
  readonly save: (input: T, key: string) => Promise<void>
  readonly children: (form: SettingsFormState) => ReactNode
  readonly submitLabel?: string
  readonly invalidMessage?: string
  /** Reads the record again after another person changed it. */
  readonly reload?: () => void
}) {
  const { t } = useMessages()
  const { busy, error, run } = useAction()
  const [invalid, setInvalid] = useState(false)
  const creationKey = useCreationKey()
  const form = useForm<Draft>({ initialValues: initial, onSubmit: values => run(async () => {
    const parsed = schema.safeParse(values)
    setInvalid(!parsed.success)
    if (!parsed.success) return
    await save(parsed.data, creationKey(parsed.data))
  }) })
  return <form className={styles.form} aria-busy={busy} onSubmit={event => {
    event.preventDefault()
    void form.submit()
  }}>
    <fieldset disabled={busy} className={styles.fields}>{children(form)}</fieldset>
    {invalid && <p className={styles.error} role="alert">{invalidMessage ?? t('error.invalidForm')}</p>}
    <RequestError error={error} />
    <div className="flex flex-wrap gap-2">
      <Button type="submit" disabled={busy}>{submitLabel ?? t('settings.save')}</Button>
      {reload && isStale(error) && <Button variant="secondary" disabled={busy} onClick={reload}>{t('settings.reload')}</Button>}
    </div>
  </form>
}

export function TextField({ form, name, label, required = false, ...props }: {
  readonly form: SettingsFormState; readonly name: string; readonly label: string
} & Omit<InputProps, 'form' | 'name' | 'defaultValue' | 'onChange' | 'value'>) {
  const value = form.getValues()[name]
  return <Field label={label} required={required}>{control => <Input {...props} {...control} name={name}
    defaultValue={typeof value === 'string' ? value : ''} onChange={event => form.setValue(name, event.currentTarget.value)} />}</Field>
}

export function ChoiceField({ form, name, label, options }: {
  readonly form: SettingsFormState; readonly name: string; readonly label: string
  readonly options: readonly { readonly value: string; readonly label: string }[]
}) {
  const { t } = useMessages()
  const value = form.getValues()[name]
  return <Field label={label} required>{control => <Select defaultValue={typeof value === 'string' ? value : ''} name={name}
    placeholder={t('settings.choose')} triggerProps={control} options={options} onValueChange={current => form.setValue(name, current)} />}</Field>
}

const strings = v.array(v.string())

export function PermissionFields({ form, label, options, name = 'permissions' }: {
  readonly form: SettingsFormState; readonly label: string; readonly options: readonly string[]; readonly name?: string
}) {
  const initial = strings.catch([]).parse(form.getValues()[name])
  return <PermissionChoices label={label} options={options} initial={initial} onChange={(permission, checked) => {
    const current = new Set(strings.catch([]).parse(form.getValues()[name]))
    if (checked) current.add(permission)
    else current.delete(permission)
    form.setValue(name, [...current].sort())
  }} />
}

export function SettingsDialog({ title, close, children }: { readonly title: string; readonly close: () => void; readonly children: ReactNode }) {
  const { t } = useMessages()
  return <Dialog.Root open onOpenChange={open => { if (!open) close() }}>
    <Dialog.Content className={styles.dialog} aria-describedby={undefined} onPointerDownOutside={event => event.preventDefault()}>
      <Dialog.Title>{title}</Dialog.Title>
      {children}
      {/* Last in the document so that the first field receives focus. */}
      <Dialog.Close asChild><IconButton className={styles.dialogClose} label={t('settings.close')}><CloseIcon /></IconButton></Dialog.Close>
    </Dialog.Content>
  </Dialog.Root>
}

export function RecordDetails<T>({ id, load, children }: {
  readonly id: string; readonly load: (id: string, signal?: AbortSignal) => Promise<Revision<T>>
  readonly children: (record: Revision<T>) => ReactNode
}) {
  const { t } = useMessages()
  const read = useCallback((signal: AbortSignal) => load(id, signal), [id, load])
  const [state, retry] = useResource(read)
  if (state.kind === 'loading') return <p role="status">{t('app.loading')}</p>
  if (state.kind === 'error') return <><RequestError error={state.error} /><Button variant="secondary" onClick={retry}>{t('app.retry')}</Button></>
  return children(state.value)
}

export function RemoveAction({ label, remove }: { readonly label: string; readonly remove: () => Promise<void> }) {
  const { t } = useMessages()
  const [confirm, setConfirm] = useState(false)
  const { busy, error, run } = useAction()
  if (!confirm) return <Button variant="danger" onClick={() => setConfirm(true)}>{label}</Button>
  return <div className={styles.confirm}>
    <p>{t('settings.confirmRemoval')}</p><RequestError error={error} />
    <Button variant="danger" disabled={busy} onClick={() => void run(remove)}>{t('settings.confirm')}</Button>
    <Button variant="secondary" disabled={busy} onClick={() => setConfirm(false)}>{t('settings.cancel')}</Button>
  </div>
}
