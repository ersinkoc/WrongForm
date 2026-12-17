import { v } from '@oxog/vld'
import { resolveText } from '@wrongform/plugin-sdk/client'
import type { AdminPageProps, BuilderContext, PluginSetup } from '@wrongform/plugin-sdk/client'
import type { AdminPage } from '@wrongform/sdk'
import { Button } from '@wrongform/ui'
import { Component, useCallback } from 'react'
import type { ComponentType, ReactNode } from 'react'
import { useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { PageHeading } from '../../page-heading.js'
import { builderModuleContext } from '../forms/builder-module-context.js'

const builderModule = v.object({ default: v.custom<PluginSetup<BuilderContext>>(value => typeof value === 'function') })
const bundlePath = /^\/_plugins\/([a-z][a-z0-9-]{1,39})\/[A-Za-z0-9.+-]+\/builder\.js\?v=[A-Za-z0-9_-]{43}$/u
const componentType = v.custom<ComponentType<AdminPageProps>>(value => typeof value === 'function')

async function loadPage(page: AdminPage, signal: AbortSignal) {
  const { pluginId, id, moduleUrl } = page
  if (bundlePath.exec(moduleUrl)?.[1] !== pluginId) throw new Error('Invalid administration module')
  const target = import.meta.env.DEV ? '/admin/__editor-runtime' + moduleUrl : moduleUrl
  const available = await fetch(target, { method: 'HEAD', signal })
  if (!available.ok) throw new Error('Administration module unavailable')
  const imported: unknown = await import(/* @vite-ignore */ target)
  const { default: setup } = builderModule.parse(imported)
  let component: ComponentType<AdminPageProps> | undefined
  await setup(builderModuleContext({ adminPages: { register(definition) {
    if (definition.id === id && !component) component = componentType.parse(definition.component)
  } } }))
  signal.throwIfAborted()
  if (!component) throw new Error('Administration page was not registered')
  return { component }
}

class PageBoundary extends Component<{ readonly children: ReactNode; readonly fallback: ReactNode }, { failed: boolean }> {
  override state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  override render() { return this.state.failed ? this.props.fallback : this.props.children }
}

export default function ExtensionPage({ page }: { readonly page: AdminPage }) {
  const { t, locale } = useMessages()
  const [resource, retry] = useResource(useCallback(signal => loadPage(page, signal), [page]))
  const title = resolveText(page.title, locale, 'en') || Object.values(page.title)[0] || page.id
  const unavailable = <div className="grid justify-items-start gap-3">
    <p role="alert">{t('app.extensionUnavailable')}</p>
    <Button variant="secondary" onClick={retry}>{t('app.retry')}</Button>
  </div>
  const Extension = resource.kind === 'ready' ? resource.value.component : undefined
  return <>
    <PageHeading>{title}</PageHeading>
    {Extension ? <PageBoundary fallback={unavailable}><Extension locale={locale} /></PageBoundary>
      : resource.kind === 'error' ? unavailable : <p role="status">{t('app.loading')}</p>}
  </>
}
