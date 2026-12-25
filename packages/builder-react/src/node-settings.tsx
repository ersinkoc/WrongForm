import type { Node, Op } from '@wrongform/builder-core'
import type { FormViewProps } from '@wrongform/renderer'
import { Accordion, Button, Field, Input, Switch } from '@wrongform/ui'
import { useState } from 'react'

const printFlags = [
  ['hidden', 'builder.hideInPrint'],
  ['pageBreakBefore', 'builder.printBreakBefore'],
  ['keepTogether', 'builder.printKeepTogether'],
] as const

interface SettingsProps {
  readonly node: Node
  readonly locale: string
  readonly checkPrintLabel: (value: string) => boolean
  readonly save: (ops: readonly Op[], label: string) => void
  readonly t: FormViewProps['t']
}

export function NodeSettings(props: SettingsProps) {
  const { node, save, t } = props
  return <Accordion.Root type="multiple">
    <Accordion.Item value="print">
      <Accordion.Header><Accordion.Trigger>{t('builder.printSettings')}</Accordion.Trigger></Accordion.Header>
      <Accordion.Content>
        <PrintSettings {...props} />
      </Accordion.Content>
    </Accordion.Item>
    <Accordion.Item value="advanced">
      <Accordion.Header><Accordion.Trigger>{t('builder.advancedSettings')}</Accordion.Trigger></Accordion.Header>
      <Accordion.Content className="grid min-w-0 gap-4">
        {node.kind !== 'display' && <Field label={t('builder.pinItem')} description={t('builder.pinItemDescription')}>{control => <Switch {...control}
          checked={node.pinned === true} onCheckedChange={value => save([
            { kind: 'node.set', nodeId: node.id, path: ['pinned'], value },
          ], t('builder.pinItem'))} />}</Field>}
        {node.kind === 'field' && <>
          <Field label={t('builder.markSensitive')} description={t('builder.sensitiveDescription')}>{control => <Switch {...control}
            checked={node.sensitive === true} onCheckedChange={value => save([
              { kind: 'node.set', nodeId: node.id, path: ['sensitive'], value },
            ], t('builder.markSensitive'))} />}</Field>
          <Field label={t('builder.excludeAnalytics')}>{control => <Switch {...control}
            checked={node.analytics?.exclude === true} onCheckedChange={value => save([
              { kind: 'node.set', nodeId: node.id, path: ['analytics', 'exclude'], value },
            ], t('builder.excludeAnalytics'))} />}</Field>
        </>}
        <dl className="m-0 grid min-w-0 gap-3 text-xs">
          <div className="grid min-w-0 gap-1">
            <dt className="text-(--wf-color-muted)">{t('builder.itemId')}</dt>
            <dd className="m-0"><code className="select-all [overflow-wrap:anywhere]">{node.id}</code></dd>
          </div>
          {node.blockRef && <div className="grid min-w-0 gap-1">
            <dt className="text-(--wf-color-muted)">{t('builder.blockReference')}</dt>
            <dd className="m-0"><code className="select-all [overflow-wrap:anywhere]">{node.blockRef.blockId}</code></dd>
          </div>}
        </dl>
      </Accordion.Content>
    </Accordion.Item>
  </Accordion.Root>
}

function PrintSettings({ node, locale, checkPrintLabel, save, t }: SettingsProps) {
  const [flags, setFlags] = useState<Partial<Record<(typeof printFlags)[number][0], boolean>>>({})
  const [label, setLabel] = useState<string>()
  const [invalid, setInvalid] = useState(false)
  const previous = node.print?.label?.[locale] ?? ''
  const value = label?.trim() ?? previous
  const changedLabel = label !== undefined && value !== previous
  const ruled = typeof node.print?.hidden === 'string'
  const ops = printFlags.flatMap(([key]): Op[] => {
    const changed = flags[key]
    return changed !== undefined && changed !== (node.print?.[key] === true)
      ? [{ kind: 'node.set', nodeId: node.id, path: ['print', key], value: changed }]
      : []
  })
  return <form className="grid min-w-0 gap-4" onSubmit={event => {
    event.preventDefault()
    if (changedLabel && !checkPrintLabel(value)) { setInvalid(true); return }
    if (changedLabel) ops.push({ kind: 'node.set', nodeId: node.id, path: ['print', 'label', locale], value })
    if (ops.length) save(ops, t('builder.applyPrintSettings'))
    setLabel(undefined)
    setFlags({})
  }}>
    {printFlags.map(([key, title]) => <Field key={key} label={t(title)}
      {...(key === 'hidden' && ruled && { description: t('builder.requiredByRule') })}>{control => <Switch {...control} disabled={key === 'hidden' && ruled}
      checked={flags[key] ?? node.print?.[key] === true}
      onCheckedChange={checked => setFlags(current => ({ ...current, [key]: checked }))} />}</Field>)}
    <Field label={t('builder.printLabel')} error={invalid ? t('builder.invalidPrintLabel') : undefined}>
      {control => <Input {...control} lang={locale} placeholder={t('builder.defaultPrintLabel')} value={label ?? previous}
        onChange={event => { setLabel(event.currentTarget.value); setInvalid(false) }} />}
    </Field>
    <Button className="justify-self-start" type="submit" variant="secondary" disabled={!changedLabel && !ops.length}>
      {t('builder.applyPrintSettings')}
    </Button>
  </form>
}
