import { paletteLabel } from '@wrongform/builder-core'
import type { NodeId, RuleReference } from '@wrongform/builder-core'
import type { FormViewProps } from '@wrongform/renderer'
import { Button, DropdownMenu } from '@wrongform/ui'
import { Fragment } from 'react'

const groups = [
  { kind: 'field', label: 'builder.ruleReferenceFields' },
  { kind: 'function', label: 'builder.ruleReferenceFunctions' },
  { kind: 'context', label: 'builder.ruleReferenceContexts' },
] as const

export function WfxReferenceMenu({ open, references, locale, onOpenChange, onChoose, onHighlight, onCloseAutoFocus, t }: {
  readonly open: boolean
  readonly references: readonly RuleReference[]
  readonly locale: string
  readonly onOpenChange: (open: boolean) => void
  readonly onChoose: (reference: RuleReference) => void
  readonly onHighlight: (nodeId: NodeId | undefined) => void
  readonly onCloseAutoFocus: (event: Event) => void
  readonly t: FormViewProps['t']
}) {
  const sections = groups.flatMap(group => {
    const choices = references.filter(reference => reference.kind === group.kind)
    return choices.length ? [{ ...group, choices }] : []
  })
  return <DropdownMenu.Root open={open} onOpenChange={onOpenChange}>
    <DropdownMenu.Trigger asChild><Button type="button" variant="ghost" aria-keyshortcuts="Control+Space">
      {t('builder.insertRuleReference')}
    </Button></DropdownMenu.Trigger>
    <DropdownMenu.Content align="start" onCloseAutoFocus={onCloseAutoFocus} portalContainer={document.body}>
      {!sections.length && <DropdownMenu.Item disabled>{t('builder.noRuleReferences')}</DropdownMenu.Item>}
      {sections.map(({ kind, label, choices }, index) => <Fragment key={kind}>
        {index > 0 && <DropdownMenu.Separator />}
        <DropdownMenu.Group aria-label={t(label)}>
          <DropdownMenu.Label className="px-2 py-1 text-xs font-medium text-(--wf-color-muted)">{t(label)}</DropdownMenu.Label>
          {choices.map(reference => {
            const name = reference.kind === 'field' && reference.label ? paletteLabel(reference.label, locale) : ''
            const nodeId = reference.kind === 'field' ? reference.nodeId : undefined
            return <DropdownMenu.Item key={reference.name} textValue={name || reference.name}
              onFocus={() => onHighlight(nodeId)} onBlur={() => onHighlight(undefined)}
              onPointerEnter={() => onHighlight(nodeId)} onPointerLeave={() => onHighlight(undefined)}
              onSelect={() => onChoose(reference)}>
              <span className="grid min-w-0 [overflow-wrap:anywhere]">
                {name && <span>{name}</span>}
                <code className="text-xs">{reference.name}{reference.kind === 'function' && reference.signature}</code>
              </span>
            </DropdownMenu.Item>
          })}
        </DropdownMenu.Group>
      </Fragment>)}
    </DropdownMenu.Content>
  </DropdownMenu.Root>
}
