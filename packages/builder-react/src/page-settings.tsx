import type { FormSchema, Op, PageFlowDraft, PageFlowError } from '@wrongform/builder-core'
import { Button, CloseIcon, Dialog, Field, IconButton, Input, MoreIcon, Tabs, Textarea } from '@wrongform/ui'
import { useRef, useState } from 'react'
import styles from './builder.module.css'
import { PageFlowSettings } from './page-flow-settings.js'
import type { PageVisualConditionOptions } from './page-visual-condition.js'
import type { WfxReferenceProps } from './wfx-field.js'

const pageText = ['title', 'description'] as const
type PageText = typeof pageText[number]

export function PageSettings({ page, pages, save, saveFlow, fields, emptyChecks, ...references }: WfxReferenceProps & {
  readonly page: FormSchema['pages'][number]
  readonly pages: FormSchema['pages']
  readonly fields: () => PageVisualConditionOptions['fields']
  readonly emptyChecks: PageVisualConditionOptions['emptyChecks']
  readonly save: (ops: readonly Op[], label: string) => void
  readonly saveFlow: (original: PageFlowDraft, draft: PageFlowDraft) => PageFlowError | null
}) {
  const { locale, t } = references
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<Partial<Record<PageText, string>>>({})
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
    if (ops.length) save(ops, t('builder.pageSettings'))
    setOpen(false)
  }

  return <Dialog.Root open={open} onOpenChange={next => {
    if (next) setDraft({})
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
