import type { AiRuleProposal, RuleSetting } from '@wrongform/builder-core'
import type { FormViewProps } from '@wrongform/renderer'
import { Button, CloseIcon, Dialog, Field, IconButton, StarIcon, Textarea } from '@wrongform/ui'
import { useEffect, useRef, useState } from 'react'
import type { AiDraftBlock } from '../ai/draft-review.js'
import { aiErrorHasSettings, aiErrorMessage, aiRequestErrorCode } from '../ai/interaction.js'
import { RuleExplanation } from './rule-explanation.js'

export interface RuleAssistant {
  readonly revision: number
  readonly field: string
  readonly unavailable: AiDraftBlock
  readonly settingsHref?: string
  propose(setting: RuleSetting, instruction: string, signal: AbortSignal): Promise<AiRuleProposal>
  apply(setting: RuleSetting, proposal: AiRuleProposal, label: string, settled: (applied: boolean) => void): boolean
}

interface DescribeRuleProps {
  readonly assistant: RuleAssistant
  readonly setting: RuleSetting
  readonly title: string
  readonly label: string
  readonly t: FormViewProps['t']
}

export function DescribeRule(props: DescribeRuleProps) {
  const { assistant, t } = props
  const [open, setOpen] = useState(false)
  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Trigger asChild><Button type="button" variant="ghost" className="justify-self-start" disabled={Boolean(assistant.unavailable)}>
      <StarIcon width={16} height={16} />{t('builder.aiRule.describe')}
    </Button></Dialog.Trigger>
    <Dialog.Content portalContainer={document.body}>
      <header className="grid min-w-0 grid-cols-[1fr_auto] items-start gap-x-3 gap-y-1">
        <Dialog.Title>{t('builder.aiRule.title')}</Dialog.Title>
        <Dialog.Close asChild><IconButton label={t('builder.closePanel')}><CloseIcon width={18} height={18} /></IconButton></Dialog.Close>
        <Dialog.Description className="col-span-2">{t('builder.aiRule.scope', { field: assistant.field, rule: props.title })}</Dialog.Description>
      </header>
      <RulePrompt {...props} close={() => setOpen(false)} />
    </Dialog.Content>
  </Dialog.Root>
}

function RulePrompt({ assistant, setting, label, t, close }: DescribeRuleProps & { readonly close: () => void }) {
  const [instruction, setInstruction] = useState('')
  const [failure, setFailure] = useState<string>()
  const [proposal, setProposal] = useState<AiRuleProposal>()
  const [running, setRunning] = useState(false)
  const [saving, setSaving] = useState(false)
  const pending = useRef<AbortController | null>(null)
  const preview = useRef<HTMLElement>(null)
  useEffect(() => () => pending.current?.abort(), [])
  useEffect(() => { if (proposal) preview.current?.focus() }, [proposal])
  const stale = proposal && proposal.rev !== assistant.revision

  async function generate() {
    if (pending.current || assistant.unavailable || !instruction.trim()) return
    const controller = new AbortController()
    pending.current = controller
    setRunning(true)
    setFailure(undefined)
    try {
      const next = await assistant.propose(setting, instruction.trim(), controller.signal)
      if (!controller.signal.aborted) setProposal(next)
    } catch (error) {
      if (!controller.signal.aborted) setFailure(aiRequestErrorCode(error))
    } finally {
      if (pending.current === controller) {
        pending.current = null
        setRunning(false)
      }
    }
  }

  function applyRule(proposal: AiRuleProposal) {
    if (stale || saving || assistant.unavailable) return
    setSaving(true)
    const queued = assistant.apply(setting, proposal, label, applied => {
      if (applied) close()
      else {
        setSaving(false)
        setFailure('save')
      }
    })
    if (!queued) {
      setSaving(false)
      setFailure('save')
    }
  }

  const alert = stale || failure === 'conflict.stale' ? t('builder.aiRule.stale')
    : failure === 'save' ? t('builder.aiCommand.saveUnavailable') : failure && t(aiErrorMessage(failure))
  return <form className="grid min-w-0 gap-4" onSubmit={event => {
    event.preventDefault()
    if (proposal) applyRule(proposal)
    else void generate()
  }}>
    {proposal ? <section className="grid min-w-0 gap-3" ref={preview} tabIndex={-1} aria-label={t('builder.aiRule.preview')}>
      <RuleExplanation text={proposal.explanation} t={t} />
      <code className="rounded-lg bg-(--wf-color-background) p-3 text-sm wrap-anywhere" dir="ltr">{proposal.expression}</code>
    </section> : <Field label={t('builder.aiRule.instruction')}>
      {control => <Textarea {...control} rows={4} maxLength={2_000} value={instruction} disabled={running}
        placeholder={t('builder.aiRule.example')} onChange={event => { setInstruction(event.currentTarget.value); setFailure(undefined) }} />}
    </Field>}
    {alert && <p role="alert" className="text-sm text-(--wf-color-danger)">{alert}</p>}
    {failure && assistant.settingsHref && aiErrorHasSettings(failure) && <a href={assistant.settingsHref}>{t('navigation.ai')}</a>}
    {(running || saving) && <p role="status">{t(running ? 'builder.aiCommand.working' : 'builder.saving')}</p>}
    <div className="flex flex-wrap justify-end gap-2">
      {proposal && <Button type="button" variant="secondary" disabled={saving} onClick={() => { setProposal(undefined); setFailure(undefined) }}>
        {t('builder.aiRule.edit')}
      </Button>}
      {running ? <Button type="button" variant="secondary" onClick={() => {
        pending.current?.abort(); pending.current = null; setRunning(false)
      }}>{t('forms.aiStop')}</Button> : <Button type="submit" disabled={Boolean(assistant.unavailable || stale || saving || !instruction.trim())}>
        {t(proposal ? 'builder.aiRule.apply' : 'builder.aiRule.propose')}
      </Button>}
    </div>
  </form>
}
