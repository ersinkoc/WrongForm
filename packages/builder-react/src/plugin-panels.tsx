import type { BuilderPanelDef, BuilderPanelProps } from '@wrongform/plugin-sdk/client'
import { Tabs } from '@wrongform/ui'
import { Component, useMemo } from 'react'
import type { ComponentType, ReactNode } from 'react'

type Panel = BuilderPanelDef<BuilderPanelProps>

class PanelBoundary extends Component<{ readonly children: ReactNode; readonly unavailable: string }, { failed: boolean }> {
  override state = { failed: false }

  static getDerivedStateFromError() { return { failed: true } }

  override render() {
    return this.state.failed ? <p role="alert" className="text-sm text-(--wf-color-muted)">{this.props.unavailable}</p> : this.props.children
  }
}

function PanelContent({ panel, scope }: { readonly panel: Panel; readonly scope: BuilderPanelProps }) {
  const schema = useMemo(() => structuredClone(scope.schema), [scope.schema])
  // The client SDK leaves the React return type to the host.
  const PanelView = panel.component as ComponentType<BuilderPanelProps>
  return <PanelView {...scope} schema={schema} selection={[...scope.selection]} />
}

export function PluginPanelTabs({ items, selected, onSelect, scope, label, defaultLabel, unavailable, children }: {
  readonly items: readonly Panel[]
  readonly selected: string
  readonly onSelect: (name: string) => void
  readonly scope: BuilderPanelProps
  readonly label: string
  readonly defaultLabel: string
  readonly unavailable: string
  readonly children: ReactNode
}) {
  if (!items.length) return children
  const active = items.some(panel => panel.name === selected) ? selected : 'base'
  const language = scope.locale.split('-')[0] ?? scope.locale
  return <Tabs.Root value={active} onValueChange={onSelect} className="grid min-w-0 content-start gap-3">
    <Tabs.List aria-label={label} className="flex flex-wrap gap-1">
      <Tabs.Trigger value="base">{defaultLabel}</Tabs.Trigger>
      {items.map(panel => <Tabs.Trigger key={panel.name} value={panel.name} className="min-w-0 whitespace-normal text-start">
        {panel.label[scope.locale] || panel.label[language] || panel.label.en || Object.values(panel.label)[0] || panel.name}
      </Tabs.Trigger>)}
    </Tabs.List>
    <Tabs.Content value="base" className="min-w-0">{children}</Tabs.Content>
    {items.map(panel => <Tabs.Content value={panel.name} key={panel.name} className="min-w-0">
      <PanelBoundary unavailable={unavailable}><PanelContent panel={panel} scope={scope} /></PanelBoundary>
    </Tabs.Content>)}
  </Tabs.Root>
}
