import type { FormVersionDetail } from '@wrongform/sdk'
import { Button } from '@wrongform/ui'
import { useCallback } from 'react'
import { RequestError, useApi, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { publicationModuleLoader } from './builder-modules.js'
import { FormSnapshotPreview } from './form-snapshot-preview.js'
import type { FormPreviewModules } from './form-snapshot-preview.js'

export function VersionPreviews({ formId, before, after }: { readonly formId: string; readonly before: string; readonly after: string }) {
  const { t } = useMessages()
  const api = useApi()
  const load = useCallback(async (signal: AbortSignal) => {
    const left = api.formVersion(formId, before, signal)
    const [older, newer, loadModules] = await Promise.all([left, before === after ? left : api.formVersion(formId, after, signal),
      publicationModuleLoader(signal, formId)])
    const olderRuntime = loadModules(older.pluginLock)
    const sameLock = Object.keys(older.pluginLock).length === Object.keys(newer.pluginLock).length &&
      Object.entries(older.pluginLock).every(([plugin, version]) => newer.pluginLock[plugin] === version)
    const [olderModules, newerModules] = await Promise.all([olderRuntime, sameLock ? olderRuntime : loadModules(newer.pluginLock)])
    return { older, newer, olderModules, newerModules }
  }, [api, formId, before, after])
  const [result, retry] = useResource(load)
  if (result.kind === 'loading') return <p role="status">{t('app.loading')}</p>
  if (result.kind === 'error') return <div className="grid gap-3">
    <RequestError error={result.error} /><Button variant="secondary" className="justify-self-start" onClick={retry}>{t('app.retry')}</Button>
  </div>
  const { older, newer, olderModules, newerModules } = result.value
  return <div className="grid min-w-0 gap-4 min-[56rem]:grid-cols-2" aria-label={t('forms.versionPreviews')}>
    <VersionPreview key={`before/${older.id}`} version={older} side="before" modules={olderModules} />
    <VersionPreview key={`after/${newer.id}`} version={newer} side="after" modules={newerModules} />
  </div>
}

function VersionPreview({ version, side, modules }: {
  readonly version: FormVersionDetail
  readonly side: 'before' | 'after'
  readonly modules: FormPreviewModules
}) {
  const { t } = useMessages()
  const title = t('forms.versionNumber', { version: version.version })
  const position = t(side === 'before' ? 'forms.compareBefore' : 'forms.compareAfter')
  return <FormSnapshotPreview schema={version.schema} capturedAt={version.publishedAt} modules={modules} label={`${position} · ${title}`}
    unavailable={t('forms.versionPreviewUnavailable')} heading={<>
      <p className="m-0 text-xs font-medium text-(--wf-color-muted)">{position}</p>
      <h3 className="m-0 truncate text-lg font-semibold">{title}</h3>
    </>} />
}
