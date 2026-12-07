import type { ApprovedAiForm } from '@wrongform/builder-react/ai'
import { readFormJson, WrongformApiError } from '@wrongform/sdk'
import type { FormMetadata, FormSchema, FormTemplateSummary } from '@wrongform/sdk'
import { AddIcon, Button, Dialog, Field, Input, LayersIcon, RadioGroup, Select } from '@wrongform/ui'
import { lazy, Suspense, useCallback, useId, useRef, useState } from 'react'
import { collectPages, RequestError, useAction, useActiveTenantId, useApi, useCreationKey, useCurrentUserId, useResource, useTenantPermissions, useWorkspacePermission } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { formBuilderPath } from '../../router.js'
import { digitizeSessionKey, forgetDigitizeJob } from './digitize-session.js'
import type { DigitizeApproval } from './digitize-session.js'

const maxCreationBytes = 1_048_576
const DigitizeDialog = lazy(() => import('./digitize-dialog.js'))
const AiGeneration = lazy(() => import('./ai-generation.js'))
const TemplateGallery = lazy(() => import('./template-gallery.js'))
type ImportState =
  | { kind: 'empty' | 'reading' | 'invalid' | 'too-large' }
  | { kind: 'ready'; schema: FormSchema; bytes: number; fileName: string; suggestedTitle: string }

interface CreateFormProps {
  readonly onCreated: (form: FormMetadata) => void
  readonly duplicate?: FormMetadata
  readonly suggestedWorkspace?: string
}

function fitTitle(title: string): string {
  return title.trim().slice(0, 200).replace(/[\uD800-\uDBFF]$/u, '')
}

export function CreateFormDialog({ onCreated, duplicate, suggestedWorkspace }: CreateFormProps) {
  const { t } = useMessages()
  const [open, setOpen] = useState(false)
  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Trigger asChild><Button variant={duplicate ? 'secondary' : 'primary'}>
      {duplicate ? <LayersIcon width={16} height={16} /> : <AddIcon width={16} height={16} />}{t(duplicate ? 'forms.duplicate' : 'forms.new')}
    </Button></Dialog.Trigger>
    {open && <CreateFormPanel {...(duplicate && { duplicate })} {...(suggestedWorkspace && { suggestedWorkspace })} onCreated={form => {
      setOpen(false)
      onCreated(form)
    }} />}
  </Dialog.Root>
}

function CreateFormPanel({ onCreated, duplicate, suggestedWorkspace }: CreateFormProps) {
  const { t, locale } = useMessages()
  const client = useApi()
  const tenantId = useActiveTenantId()
  const userId = useCurrentUserId()
  const canReadTemplates = useWorkspacePermission('forms:read')
  const canUseAi = useTenantPermissions().includes('ai:use')
  const load = useCallback((signal: AbortSignal) => collectPages(client.formWorkspaceOptions, signal), [client])
  const [result, retry] = useResource(load)
  const [name, setName] = useState<string | null>(null)
  const [source, setSource] = useState<'blank' | 'json' | 'template' | 'ai' | 'digitize'>('blank')
  const [imported, setImported] = useState<ImportState>({ kind: 'empty' })
  const [generated, setGenerated] = useState<ApprovedAiForm>()
  const [digitized, setDigitized] = useState<DigitizeApproval>()
  const [template, setTemplate] = useState<FormTemplateSummary>()
  const [selected, setSelected] = useState(duplicate?.workspaceId ?? suggestedWorkspace ?? '')
  const nameInput = useRef<HTMLInputElement>(null)
  const importAttempt = useRef(0)
  const sourceLabel = useId()
  const { busy, error, run } = useAction()
  const keyFor = useCreationKey()
  const locations = result.kind === 'ready' ? result.value : []
  const workspaceId = locations.length === 1 ? locations[0]?.id : locations.find(location => location.id === selected)?.id
  const schema = source === 'json' && imported.kind === 'ready' ? imported : undefined
  const selectedTemplate = source === 'template' ? template : undefined
  const aiProposal = source === 'ai' ? generated : undefined
  const digitizeApproval = source === 'digitize' ? digitized : undefined
  const digitizeKey = digitizeSessionKey(tenantId, userId, workspaceId)
  const formName = name ?? (duplicate ? fitTitle(t('forms.copyTitle', { title: duplicate.title }))
    : schema?.suggestedTitle ?? fitTitle(selectedTemplate?.name ?? aiProposal?.transaction.label ?? digitizeApproval?.proposal.transaction.label ?? ''))
  const title = formName.trim()
  // The request limit covers the UTF-8 envelope as well as the schema. `null` takes four bytes.
  const tooLarge = schema !== undefined
    && schema.bytes + new TextEncoder().encode(JSON.stringify({ title, workspaceId, from: { importSchema: null } })).byteLength - 4 > maxCreationBytes
  const canCreate = !busy && Boolean(title && workspaceId) && (source === 'blank' || schema !== undefined && !tooLarge || selectedTemplate !== undefined || aiProposal !== undefined || digitizeApproval !== undefined)

  async function importFile(file: File | undefined) {
    const attempt = ++importAttempt.current
    if (!file) { setImported({ kind: 'empty' }); return }
    if (file.size > maxCreationBytes) { setImported({ kind: 'too-large' }); return }
    setImported({ kind: 'reading' })
    const raw = await file.text().catch(() => '')
    if (attempt !== importAttempt.current) return
    const parsed = readFormJson(raw)
    if (!parsed) { setImported({ kind: 'invalid' }); return }
    const bytes = new TextEncoder().encode(JSON.stringify(parsed)).byteLength
    const suggestedTitle = fitTitle(file.name.replace(/\.json$/iu, ''))
    setImported({ kind: 'ready', schema: parsed, bytes, fileName: file.name, suggestedTitle })
  }

  return <Dialog.Content className={source === 'template' || source === 'ai' || source === 'digitize' ? 'grid gap-3 [inline-size:min(64rem,calc(100%-2rem))]!' : 'grid gap-3'}
    onPointerDownOutside={event => event.preventDefault()} onEscapeKeyDown={event => { if (busy) event.preventDefault() }}
    onOpenAutoFocus={event => { event.preventDefault(); nameInput.current?.focus() }}>
    <Dialog.Title>{t(duplicate ? 'forms.duplicate' : 'forms.new')}</Dialog.Title>
    <Dialog.Description className="sr-only">{t(duplicate ? 'forms.copyDescription' : 'forms.newDescription')}</Dialog.Description>
    <form className="grid min-w-0 gap-4" aria-busy={busy} onSubmit={event => {
      event.preventDefault()
      if (!canCreate || !workspaceId) return
      const input = { title, workspaceId }
      if (duplicate) {
        void run(async () => onCreated(await client.duplicateForm(duplicate.id, input, keyFor(input))))
      } else if (schema) {
        const request = { ...input, schema: schema.schema }
        void run(async () => onCreated(await client.createImportedForm(request, keyFor(request))))
      } else if (selectedTemplate) {
        const request = { ...input, templateId: selectedTemplate.id }
        void run(async () => onCreated(await client.createTemplateForm(request, keyFor(request))))
      } else if (aiProposal || digitizeApproval) {
        void run(async () => {
          try {
            let form: FormMetadata
            if (digitizeApproval) {
              const request = { ...input, jobId: digitizeApproval.jobId }
              form = await client.createFormFromDigitize(request, keyFor(request))
              forgetDigitizeJob(digitizeKey)
            } else if (aiProposal) {
              const request = { ...input, aiProposal }
              form = await client.createAiForm(request, keyFor(request))
            } else return
            onCreated(form)
            window.location.assign(formBuilderPath(form.id))
          } catch (failure) {
            if (failure instanceof WrongformApiError && failure.code === 'conflict.ai_proposal_changed') {
              setGenerated(undefined)
              setDigitized(undefined)
            }
            throw failure
          }
        })
      } else void run(async () => onCreated(await client.createBlankForm(input, keyFor(input))))
    }}>
      {!duplicate && <><Field label={<span id={sourceLabel}>{t('forms.startFrom')}</span>}>{control => <RadioGroup {...control}
        aria-labelledby={sourceLabel} appearance="buttons" value={source} disabled={busy}
        options={[{ value: 'blank', label: t('forms.blank') }, ...(canReadTemplates ? [{ value: 'template', label: t('forms.templateGallery') }] : []),
          ...(canUseAi ? [{ value: 'ai', label: t('forms.withAi') }, { value: 'digitize', label: t('forms.digitizeSource') }] : []), { value: 'json', label: t('forms.importJson') }]}
        onValueChange={value => {
          setGenerated(undefined)
          setDigitized(undefined)
          setSource(value === 'json' || value === 'template' || value === 'ai' || value === 'digitize' ? value : 'blank')
        }} />}</Field>
      {source === 'template' && <Suspense fallback={<p role="status">{t('app.loading')}</p>}>
        <TemplateGallery selected={selectedTemplate} onSelect={setTemplate} disabled={busy} />
      </Suspense>}
      <div hidden={source !== 'json'} className={source === 'json' ? 'grid min-w-0 gap-2' : 'hidden'}>
        <Field label={t('forms.importFile')} required>{control => <Input {...control} type="file" accept=".json,application/json"
          disabled={busy || source !== 'json'} className="min-w-0 file:me-3 file:rounded-md file:border-0 file:bg-(--wf-color-background) file:px-3 file:py-1"
          onChange={event => void importFile(event.currentTarget.files?.[0])} />}</Field>
        {imported.kind === 'reading' && <p role="status">{t('app.loading')}</p>}
        {(imported.kind === 'invalid' || imported.kind === 'too-large' || tooLarge) && <p role="alert" className="text-sm text-(--wf-color-danger)">
          {t(imported.kind === 'invalid' ? 'forms.importInvalid' : 'forms.importTooLarge')}
        </p>}
        {schema && !tooLarge && <p role="status" className="min-w-0 break-words text-sm text-(--wf-color-muted)">
          {t('forms.importReady', { name: schema.fileName })}
        </p>}
      </div></>}
      {(source !== 'digitize' || digitizeApproval) && <Field label={t('forms.title')} required>{control => (
        <Input {...control} ref={nameInput} value={formName} onChange={event => setName(event.target.value)} maxLength={200} disabled={busy} />
      )}</Field>}
      {result.kind === 'loading' && <p role="status">{t('app.loading')}</p>}
      {result.kind === 'error' && <div>
        <RequestError error={result.error} /><Button type="button" variant="secondary" onClick={retry}>{t('app.retry')}</Button>
      </div>}
      {result.kind === 'ready' && !locations.length && <p role="status">{t('forms.noLocation')}</p>}
      {locations.length > 1 && <Field label={t('forms.location')} required>{control => (
        <Select triggerProps={control} disabled={busy} value={selected} onValueChange={value => { setSelected(value); setGenerated(undefined); setDigitized(undefined) }} placeholder={t('forms.pickLocation')}
          options={locations.toSorted((a, b) => a.name.localeCompare(b.name, locale)).map(({ id, name }) => ({ value: id, label: name }))} />
      )}</Field>}
      {source === 'ai' && <Suspense fallback={<p role="status">{t('app.loading')}</p>}>
        <AiGeneration key={workspaceId ?? 'no-workspace'} workspaceId={workspaceId} disabled={busy} onApproval={setGenerated} />
      </Suspense>}
      {source === 'digitize' && <Suspense fallback={<p role="status">{t('app.loading')}</p>}>
        <DigitizeDialog key={digitizeKey ?? workspaceId ?? 'no-workspace'} workspaceId={workspaceId} storageKey={digitizeKey}
          disabled={busy} onApproval={setDigitized} />
      </Suspense>}
      <RequestError error={error} />
      <div className="flex flex-wrap justify-end gap-2">
        <Dialog.Close asChild><Button variant="secondary" type="button" disabled={busy}>{t('settings.cancel')}</Button></Dialog.Close>
        <Button type="submit" disabled={!canCreate}>{t(duplicate ? 'forms.createCopy' : 'forms.create')}</Button>
      </div>
    </form>
  </Dialog.Content>
}
