import type { FormSchema, Op, PageFlowDraft, PageFlowError } from '@wrongform/builder-core'
import { Button, CloseIcon, Dialog, Field, IconButton, Input, MoreIcon, Switch, Tabs, Textarea } from '@wrongform/ui'
import { useRef, useState } from 'react'
import styles from './builder.module.css'
import { PageFlowSettings } from './page-flow-settings.js'
import type { PageVisualConditionOptions } from './page-visual-condition.js'
import type { WfxReferenceProps } from './wfx-field.js'

const pageText = ['title', 'description'] as const
type PageText = typeof pageText[number]
interface PageOrder { readonly shuffle: boolean; readonly pinned: boolean; readonly shufflePages: boolean }

export function PageSettings({ page, pages, shufflePages, wizard, save, saveFlow, fields, emptyChecks, ...references }: WfxReferenceProps & {
  readonly page: FormSchema['pages'][number]
  readonly pages: FormSchema['pages']
  readonly shufflePages: boolean
  readonly wizard: boolean
  readonly fields: () => PageVisualConditionOptions['fields']
  readonly emptyChecks: PageVisualConditionOptions['emptyChecks']
  readonly save: (ops: readonly Op[], label: string) => void
  readonly saveFlow: (original: PageFlowDraft, draft: PageFlowDraft) => PageFlowError | null
}) {
  const { locale, t } = references
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<Partial<Record<PageText, string>>>({})
  const [order, setOrder] = useState<Partial<PageOrder>>({})
  const currentOrder: PageOrder = { shuffle: page.shuffle === true, pinned: page.pinned === true, shufflePages }
  const [timeLimit, setTimeLimit] = useState<string>()
  const titleInput = useRef<HTMLInputElement>(null)

  function apply() {
    const ops: Op[] = []
    for (const key of pageText) {
      const translations = page[key]
      const current = translations?.[locale]
      const value = draft[key]
      if (value === undefined || value === current) continue
      const path: [PageText, string] = [key, locale]
      if (value.trim()) ops.push({ kind: 'page.set', pageId: page.id, path, value })
      else if (translations && Object.keys(translations).some(language => language !== locale)) {
        ops.push({ kind: 'page.set', pageId: page.id, path, value: '' })
      } else if (translations) ops.push({ kind: 'page.unset', pageId: page.id, path: [key] })
    }
    for (const key of ['shuffle', 'pinned'] as const) {
      const value = order[key]
      if (value !== undefined && value !== currentOrder[key]) ops.push({ kind: 'page.set', pageId: page.id, path: [key], value })
    }
    const seconds = timeLimit === undefined ? page.timeLimitSeconds : timeLimit === '' ? undefined : Number(timeLimit)
    if (seconds !== page.timeLimitSeconds) ops.push(seconds === undefined
      ? { kind: 'page.unset', pageId: page.id, path: ['timeLimitSeconds'] }
      : { kind: 'page.set', pageId: page.id, path: ['timeLimitSeconds'], value: seconds })
    if (order.shufflePages !== undefined && order.shufflePages !== shufflePages) {
      ops.push({ kind: 'form.set', path: ['settings', 'shufflePages'], value: order.shufflePages })
    }
    if (ops.length) save(ops, t('builder.pageSettings'))
    setOpen(false)
  }

  return <Dialog.Root open={open} onOpenChange={next => {
    if (next) { setDraft({}); setOrder({}); setTimeLimit(undefined) }
    setOpen(next)
  }}>
    <Dialog.Trigger asChild><IconButton label={t('builder.pageSettings')} title={t('builder.pageSettings')}>
      <MoreIcon width={18} height={18} />
    </IconButton></Dialog.Trigger>
    <Dialog.Content className={styles.drawer} portalContainer={document.body} aria-describedby={undefined}
      onOpenAutoFocus={event => {
        if (!titleInput.current) return
        event.preventDefault()
        titleInput.current.focus()
      }}>
      <div className={styles.drawerHeader}>
        <Dialog.Title>{t('builder.pageSettings')}</Dialog.Title>
        <Dialog.Close asChild><IconButton label={t('builder.closePanel')}><CloseIcon width={18} height={18} /></IconButton></Dialog.Close>
      </div>
      <Tabs.Root defaultValue="content" className="grid gap-4">
        <Tabs.List aria-label={t('builder.pageSettings')}>
          <Tabs.Trigger value="content">{t('builder.pageContent')}</Tabs.Trigger>
          <Tabs.Trigger value="flow">{t('builder.pageFlow')}</Tabs.Trigger>
        </Tabs.List>
        <Tabs.Content value="content">
          <form className="grid gap-3" onSubmit={event => { event.preventDefault(); apply() }}>
            <Field label={t('builder.pageTitle')}>{control => <Input {...control} ref={titleInput}
              value={draft.title ?? page.title?.[locale] ?? ''} onChange={event => {
                const title = event.currentTarget.value
                setDraft(previous => ({ ...previous, title }))
              }} />}</Field>
            <Field label={t('builder.pageDescription')}>{control => <Textarea {...control} rows={4}
              value={draft.description ?? page.description?.[locale] ?? ''} onChange={event => {
                const description = event.currentTarget.value
                setDraft(previous => ({ ...previous, description }))
              }} />}</Field>
            {(['shuffle', ...(pages.length > 1 ? ['shufflePages', 'pinned'] as const : [])] as const).map(key =>
              <Field key={key} label={t(`builder.pageOrder.${key}`)}>{control => <Switch {...control} checked={order[key] ?? currentOrder[key]}
                onCheckedChange={value => setOrder(previous => ({ ...previous, [key]: value }))} />}</Field>)}
            {(wizard || page.timeLimitSeconds !== undefined) && <Field label={t('builder.time.page')} description={t('builder.time.pageHelp')}>{control =>
              <Input {...control} type="number" min={1} max={86_400} step={1} value={timeLimit ?? page.timeLimitSeconds ?? ''}
                onChange={event => setTimeLimit(event.currentTarget.value)} />}</Field>}
            <Button className="justify-self-start" type="submit">{t('builder.applyPageChanges')}</Button>
          </form>
        </Tabs.Content>
        <Tabs.Content value="flow" forceMount className="data-[state=inactive]:hidden">
          <PageFlowSettings page={page} pages={pages} fields={fields} emptyChecks={emptyChecks} {...references} apply={(original, draft) => {
            const error = saveFlow(original, draft)
            if (!error) setOpen(false)
            return error
          }} />
        </Tabs.Content>
      </Tabs.Root>
    </Dialog.Content>
  </Dialog.Root>
}
