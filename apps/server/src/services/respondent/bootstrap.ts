import { v } from '@oxog/vld'
import { runsPublishedPlugin, WfError } from '@wrongform/kernel'
import type { ClientPluginBundle, DatabasePools, SqlExecutor, TenantContentReader, WrongformKernel } from '@wrongform/kernel'
import { respondentBootstrapSchema, runtimePresentationSchema } from '../../api/schemas/respondent.js'
import type { RespondentDraft, RespondentVerified } from '../../api/schemas/respondent.js'
import { storedTenantSettings } from '../../api/schemas/tenant-settings.js'
import { pluginBundleUrl } from '../../http/import-map.js'
import type { PublishedTenantScriptSources } from '../scripts/published-functions.js'
import { formUsesMap } from '../builder-catalog/contributions.js'
import type { MapService } from '../maps/map-service.js'
import { assignedThemeMedia } from '../themes/assigned-media.js'
import { sanitizeThemeCss } from '../themes/css-sanitizer.js'
import type { PreparedRespondent } from './session-start.js'
import { verifiedFieldValues } from './verification-fields.js'

export async function respondentPresentation(database: DatabasePools, tenantId: string, formId: string,
  content?: Pick<TenantContentReader, 'read'>) {
  return database.withTenant(tenantId, authority => content
    ? content.read(tenantId, authority, tx => readRespondentPresentation(tx, authority, tenantId, formId))
    : readRespondentPresentation(authority, authority, tenantId, formId))
}

export async function readRespondentPresentation(tx: SqlExecutor, authority: SqlExecutor, tenantId: string, formId: string) {
  const [row] = await tx.query(`
    SELECT t.settings, theme.id AS theme_id, theme.tokens, theme.custom_css
    FROM core.forms f
    JOIN core.tenants t ON t.id = f.tenant_id AND t.status = 'active'
    LEFT JOIN core.themes theme ON theme.tenant_id = f.tenant_id AND theme.id = f.theme_id
    WHERE f.tenant_id = $1 AND f.id = $2 AND f.deleted_at IS NULL
  `, [tenantId, formId])
  if (!row) throw new WfError('forms.not_found', 'The form was not found')
  const images = typeof row.theme_id === 'string' ? await assignedThemeMedia(tx, tenantId, formId, { themeId: row.theme_id }) : []
  const settings = tx === authority ? row.settings : (await authority.query(
    'SELECT settings FROM core.tenants WHERE id = $1', [tenantId],
  ))[0]?.settings
  const { timezone, branding } = storedTenantSettings.parse(settings)
  const { primary, primaryContrast } = branding
  const tokens = row.tokens === null ? {} : v.record(v.json<unknown>()).parse(row.tokens)
  const theme: Record<string, unknown> = { ...(primary && { primary }), ...(primaryContrast && { primaryContrast }), ...tokens }
  delete theme.customCss
  delete theme.media
  if (typeof row.custom_css === 'string') {
    const scoped = sanitizeThemeCss(row.custom_css)
    if (scoped.success && scoped.css) theme.customCss = scoped.css
  }
  const logoFileId = images.find(image => image.logo)?.id
  const backgroundFileId = images.find(image => image.background)?.id
  if (logoFileId || backgroundFileId) theme.media = { ...(logoFileId && { logoFileId }), ...(backgroundFileId && { backgroundFileId }) }
  return { theme, timezone }
}

export function lockedRuntimeBundles(bundles: readonly ClientPluginBundle[], lock: Readonly<Record<string, string>>) {
  return bundles.filter(bundle => {
    const published = Object.hasOwn(lock, bundle.pluginId) ? lock[bundle.pluginId] : undefined
    return bundle.entry === 'runtime' && published !== undefined && runsPublishedPlugin(bundle, published)
  })
    .map(bundle => ({ id: bundle.pluginId, version: bundle.version, runtimeUrl: pluginBundleUrl(bundle), integrity: bundle.integrity }))
}

export function publishedRemoteValidators({ schema, pluginLock }: PreparedRespondent['form'], registries: WrongformKernel['registries']) {
  return [...new Set(Object.values(schema.nodes).flatMap(node => {
    if (node.kind !== 'field') return []
    return (node.validations ?? []).flatMap(rule => {
      const contribution = registries.remoteValidators.get(rule.id)
      return contribution && Object.hasOwn(pluginLock, contribution.pluginId) ? [rule.id] : []
    })
  }))]
}

export async function createRespondentBootstrap({ link, form, session }: PreparedRespondent, {
  timezone, theme, plugins, kernel, requestId, draft, verified = {}, scripts, analyticsAvailable, maps,
}: Awaited<ReturnType<typeof respondentPresentation>> & {
  readonly plugins: ReturnType<typeof lockedRuntimeBundles>
  readonly kernel: Pick<WrongformKernel, 'hooks' | 'registries'>
  readonly requestId: string
  readonly draft?: RespondentDraft
  readonly verified?: RespondentVerified
  readonly scripts?: PublishedTenantScriptSources
  readonly analyticsAvailable?: boolean
  readonly maps?: MapService | undefined
}) {
  const { id, title, versionId, version, schema } = form
  const remoteValidators = publishedRemoteValidators(form, kernel.registries)
  const bootstrap = respondentBootstrapSchema.parse({
    session: { id: session.id, timezone, locale: session.locale, nowAnchor: session.nowAnchor.toISOString(), expiresAt: session.expiresAt.toISOString() },
    form: { id, versionId, version, title, schema }, registry: { plugins, ...(remoteValidators.length > 0 && { remoteValidators }) }, theme, messages: {}, verified,
    ...(analyticsAvailable && schema.settings.analytics.enabled && { analyticsEnabled: true }),
    ...(maps && formUsesMap(kernel.registries, schema.nodes) && { map: maps.info }),
    ...(draft && { draft: { ...draft, values: { ...draft.values, ...verifiedFieldValues(schema, verified) } } }),
    initialValues: session.initialValues, linkContext: session.linkContext, lockedKeys: session.lockedKeys,
  })
  const { payload } = await kernel.hooks.run('runtime.bootstrap', {
    form: { id, title }, version: { id: versionId, version }, link: { id: link.id, kind: link.kind }, payload: bootstrap,
  }, { tenantId: link.tenantId, requestId })
  const presentation = runtimePresentationSchema.safeParse({ theme: payload.theme ?? theme, messages: payload.messages ?? {} })
  const registry = {
    ...bootstrap.registry,
    ...(scripts?.functions.length && { tenantScripts: scripts.functions }),
    ...(scripts?.validators.length && { tenantValidatorScripts: scripts.validators }),
  }
  if (!presentation.success) return { ...bootstrap, registry }
  const presentedTheme = { ...presentation.data.theme }
  delete presentedTheme.customCss
  delete presentedTheme.media
  if (typeof theme.customCss === 'string') presentedTheme.customCss = theme.customCss
  if (theme.media !== undefined) presentedTheme.media = theme.media
  return { ...bootstrap, registry, theme: presentedTheme, messages: presentation.data.messages }
}
