import { v } from '@oxog/vld'
import { resolveText } from '@wrongform/plugin-sdk/client'
import type { AdminPageProps } from '@wrongform/plugin-sdk/client'
import type { AdminPage } from '@wrongform/sdk'
import { Button } from '@wrongform/ui'
import { useCallback } from 'react'
import type { ComponentType } from 'react'
import { useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { PageHeading } from '../../page-heading.js'
import { ExtensionBoundary } from '../../extension-boundary.js'
import { loadVerifiedBuilderModule } from '../forms/verified-builder-module.js'
import { builderModuleContext } from '../forms/builder-module-context.js'

const componentType = v.custom<ComponentType<AdminPageProps>>(value => typeof value === 'function')

async function loadPage(page: AdminPage, signal: AbortSignal) {
  const setup = await loadVerifiedBuilderModule(page, signal)
  let component: ComponentType<AdminPageProps> | undefined
  await setup(builderModuleContext({ adminPages: { register(definition) {
    if (definition.id === page.id && !component) component = componentType.parse(definition.component)
  } } }))
  signal.throwIfAborted()
  if (!component) throw new Error('Administration page was not registered')
  return { component }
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
    {Extension ? <ExtensionBoundary fallback={unavailable}><Extension locale={locale} /></ExtensionBoundary>
      : resource.kind === 'error' ? unavailable : <p role="status">{t('app.loading')}</p>}
  </>
}
