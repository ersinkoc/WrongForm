import { v } from '@oxog/vld'
import type { DashboardWidgetInspectorProps, DashboardWidgetProps } from '@wrongform/plugin-sdk/client'
import type { DashboardExtension, DashboardPluginWidget } from '@wrongform/sdk'
import { useCallback } from 'react'
import type { ComponentType } from 'react'
import { useResource } from '../../api.js'
import { ExtensionBoundary } from '../../extension-boundary.js'
import { useMessages } from '../../i18n.js'
import { builderModuleContext } from '../forms/builder-module-context.js'
import { loadVerifiedBuilderModule } from '../forms/verified-builder-module.js'

const widgetComponent = v.custom<ComponentType<DashboardWidgetProps>>(value => typeof value === 'function')
const widgetInspector = v.custom<ComponentType<DashboardWidgetInspectorProps>>(value => typeof value === 'function')
type WidgetRegistration = { readonly component: ComponentType<DashboardWidgetProps>; readonly inspector?: ComponentType<DashboardWidgetInspectorProps> }

export function usePluginWidget(widget: DashboardPluginWidget | undefined) {
  return useResource(useCallback(async signal => {
    if (!widget) return null
    const setup = await loadVerifiedBuilderModule(widget, signal)
    let registration: WidgetRegistration | undefined
    await setup(builderModuleContext({ dashboardWidgets: { register(definition) {
      if (registration || widget.pluginId + '/' + definition.name !== widget.type) return
      const component = widgetComponent.parse(definition.component)
      const inspector = definition.inspector === undefined ? undefined : widgetInspector.parse(definition.inspector)
      registration = { component, ...(inspector && { inspector }) }
    } } }))
    signal.throwIfAborted()
    if (!registration) throw new Error('Dashboard widget was not registered')
    return { type: widget.type, ...registration }
  }, [widget]))[0]
}

export function PluginWidgetView({ widget, config, result }: {
  readonly widget: DashboardPluginWidget | undefined
  readonly config: unknown
  readonly result: DashboardExtension
}) {
  const { locale } = useMessages()
  const resource = usePluginWidget(widget)
  const View = resource.kind === 'ready' && resource.value?.type === widget?.type ? resource.value?.component : undefined
  const summary = <p className="m-0 whitespace-pre-wrap wrap-anywhere text-sm text-(--wf-color-muted)">{result.summary}</p>
  return <section className="grid gap-2">
    <h2 className="m-0 wrap-anywhere text-base font-semibold">{result.title}</h2>
    {View ? <ExtensionBoundary fallback={summary}><View config={config} data={result.data} locale={locale} /></ExtensionBoundary> : summary}
  </section>
}
