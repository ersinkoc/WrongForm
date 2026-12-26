import { Builder, createWebSocketBuilderTransport, parseBuilderField, parseFieldPresets, parseBuilderValidator, previewScenarioScope, resolveNodeVersion } from '@wrongform/builder-react'
import type { BuilderField, BuilderMediaLibrary, BuilderProps } from '@wrongform/builder-react'
import { WrongformApiError } from '@wrongform/sdk'
import { Button } from '@wrongform/ui'
import { useCallback, useMemo, useState } from 'react'
import '@wrongform/builder-react/styles.css'
import '@wrongform/renderer/styles.css'
import { collectPages, RequestError, useActiveTenantId, useApi, useCurrentUserId, useResource, useTenantPermissions, useWorkspacePermission } from '../../api.js'
import { createAdminI18n, languageOf, roleName, useMessages } from '../../i18n.js'
import type { Message } from '../../i18n.js'
import { formBuilderPattern, formBuilderPreviewPath, formDetailsPath, formDocumentsPath, formSharePath, matchPath, useRoute } from '../../router.js'
import { loadBuilderLints, loadBuilderModules, loadBuilderPanels } from './builder-modules.js'
import { EditorLoading } from './editor-loading.js'
import { EditorRecovery, EditorStartupError, editorStep } from './editor-recovery.js'

export default function FormBuilder() {
  const { pathname } = useRoute()
  const id = matchPath(formBuilderPattern, pathname)?.formId
  const tenantId = useActiveTenantId()
  const userId = useCurrentUserId()
  if (!id || !tenantId || !userId) return null
  const scope = previewScenarioScope(tenantId, userId, id)
  return <BuilderRoute key={scope} id={id} tenantId={tenantId} scenarioScope={scope} />
}

function BuilderRoute({ id, tenantId, scenarioScope }: { readonly id: string; readonly tenantId: string; readonly scenarioScope: string }) {
  const { locale, t } = useMessages()
  const client = useApi()
  const [previewI18n] = useState(() => ({ en: createAdminI18n('en'), tr: createAdminI18n('tr') }))
  const media = useMemo<BuilderMediaLibrary>(() => ({
    list: (cursor, signal) => client.formMedia(id, cursor, signal),
    upload: (file, key, signal) => client.uploadFormMedia(id, file, key, signal),
    preview: (fileId, signal) => client.previewFormMedia(id, fileId, signal),
  }), [client, id])
  const [transport] = useState(() => createWebSocketBuilderTransport({ tenantId, formId: id }))
  const load = useCallback(async (signal: AbortSignal) => {
    const formRequest = editorStep('form', request => client.form(id, request), signal)
    const [{ value: form }, catalog, modules, draft] = await Promise.all([
      formRequest, formRequest.then(({ value }) => editorStep('form', request => client.builderCatalog(value.workspaceId, request), signal)),
      editorStep('plugins', request => loadBuilderModules(request, id, tenantId), signal),
      editorStep('draft', request => transport.getDraft(request), signal),
    ])
    if (!draft.success) {
      const { error } = draft
      throw error.code === 'request_failed' ? new WrongformApiError(error.status, error.apiCode, error.requestId) : new EditorStartupError('draft')
    }
    const entries = new Map(catalog.fields.map(entry => [entry.id, entry]))
    const fields: BuilderField[] = catalog.fields.flatMap(entry => {
      const field = parseBuilderField(entry)
      const definition = modules.fields.get(entry.id)
      if (!field || definition?.kind !== entry.kind || definition?.version !== entry.version) return []
      return [{ ...field, ...(definition.defaultValueExpression !== undefined && { defaultValueExpression: definition.defaultValueExpression }),
        ...(definition.presets && { presets: parseFieldPresets(definition.presets, definition.propsSchema) }) }]
    })
    const validators = (catalog.validators ?? []).flatMap(entry => {
      const validator = parseBuilderValidator(entry)
      return validator ? [validator] : []
    })
    const expressions = new Map([...modules.engineRegistry.fields].map(([type, definition]) => [type, Object.keys(definition.expressions ?? {})]))
    return { form, fields, validators, lintPlugins: catalog.lintPlugins, panelPlugins: catalog.panelPlugins, draft: draft.data, modules,
      registry(type: string, version: number) {
        const definition = modules.fields.get(type)
        const resolved = definition && entries.get(type)?.version === definition.version ? resolveNodeVersion(definition, version) : undefined
        const expressionProps = expressions.get(type)
        return resolved && expressionProps?.length ? { ...resolved, expressionProps } : resolved
      },
    }
  }, [client, id, tenantId, transport])
  const [state, retry] = useResource(load)
  const workspaceId = state.kind === 'ready' ? state.value.form.workspaceId : undefined
  const canEdit = useWorkspacePermission('forms:edit', workspaceId)
  const canManageDocuments = useWorkspacePermission('documents:manage', workspaceId)
  const canRead = useWorkspacePermission('forms:read', workspaceId)
  const canComment = useWorkspacePermission('forms:comment', workspaceId)
  const canPublish = useWorkspacePermission('forms:publish', workspaceId)
  const canManageLinks = useWorkspacePermission('links:manage', workspaceId)
  const tenantPermissions = useTenantPermissions()
  const canSaveBlocks = tenantPermissions.includes('blocks:manage')
  const canListMembers = tenantPermissions.includes('members:manage')
  const canListRoles = tenantPermissions.includes('roles:manage')
  const loadNotificationDirectory = useCallback<NonNullable<BuilderProps['loadNotificationDirectory']>>(async signal => {
    const [members, roles] = await Promise.all([
      canListMembers ? collectPages(client.members, signal) : [],
      canListRoles ? collectPages(client.roles, signal) : [],
    ])
    return {
      members: members.filter(member => member.status === 'active').map(member => ({
        value: member.userId, label: `${member.name} · ${member.email}`,
      })),
      roles: roles.map(role => ({ value: role.key, label: roleName(role, locale) })),
    }
  }, [client, canListMembers, canListRoles, locale])
  const panelPlugins = canEdit && state.kind === 'ready' ? state.value.panelPlugins : undefined
  const getPanels = useCallback((signal: AbortSignal) =>
    panelPlugins?.length ? loadBuilderPanels(signal, id, tenantId, panelPlugins) : Promise.resolve([]), [id, tenantId, panelPlugins])
  const [panels] = useResource(getPanels)
  const lintPlugins = state.kind === 'ready' ? state.value.lintPlugins : undefined
  const loadSuggestions = useCallback<NonNullable<BuilderProps['loadSuggestions']>>(
    signal => loadBuilderLints(signal, id, tenantId, lintPlugins ?? []), [id, tenantId, lintPlugins],
  )
  const requestAiFormReview = useCallback<NonNullable<BuilderProps['requestAiFormReview']>>(
    (input, signal) => client.reviewFormDraft(id, input, signal), [client, id],
  )
  const requestAiTranslations = useCallback<NonNullable<BuilderProps['requestAiTranslations']>>(
    (input, signal) => client.proposeFormTranslations(id, input, signal), [client, id],
  )
  const requestAiRule = useCallback<NonNullable<BuilderProps['requestAiRule']>>(
    (input, signal) => client.proposeFormAiRule(id, input, signal), [client, id],
  )
  const requestAiEdit = useCallback<NonNullable<BuilderProps['requestAiEdit']>>(
    (input, signal) => client.proposeFormAiEdit(id, input, signal), [client, id],
  )
  const requestAiChat = useCallback<NonNullable<BuilderProps['requestAiChat']>>(
    (input, signal, etag, thread) => etag ? client.continueFormAiConversation(id, input.message, etag, signal, thread)
      : client.chatAboutForm(id, input, signal), [client, id],
  )
  const loadAiConversation = useCallback<NonNullable<BuilderProps['loadAiConversation']>>(
    (signal, thread) => client.formAiConversation(id, signal, thread), [client, id],
  )
  const aiConversations = useMemo<NonNullable<BuilderProps['aiConversations']>>(() => ({
    list: (signal, cursor) => client.formAiConversations(id, signal, cursor),
    start: signal => client.startFormAiConversation(id, signal),
  }), [client, id])
  const loadDatasets = useCallback<NonNullable<BuilderProps['loadDatasets']>>(
    signal => collectPages((cursor, request) => client.datasets(false, cursor, request), signal), [client],
  )
  const loadBlocks = useCallback(async (signal: AbortSignal) => workspaceId ? (await client.builderCatalog(workspaceId, signal)).blocks ?? [] : [], [client, workspaceId])
  const loadPrintPreview = useCallback<NonNullable<BuilderProps['loadPrintPreview']>>(
    (input, signal) => client.draftPrintPreview(id, input, signal), [client, id],
  )
  const loadPrintTemplates = useCallback<NonNullable<BuilderProps['loadPrintTemplates']>>(
    signal => collectPages((cursor, request) => client.draftPrintTemplates(id, cursor, request), signal), [client, id],
  )
  if (state.kind === 'loading') return <EditorLoading formId={id} />
  if (state.kind === 'error' && !(state.error instanceof WrongformApiError)) return <EditorRecovery formId={id} error={state.error} />
  if (state.kind === 'error') return <main className="mx-auto grid min-h-dvh max-w-lg content-center gap-4 p-6">
    <a href={formDetailsPath(id)}>{t('builder.back')}</a>
    <RequestError error={state.error} /><Button variant="secondary" className="justify-self-start" onClick={retry}>{t('app.retry')}</Button>
  </main>
  const { form, draft, registry, modules, fields, validators } = state.value
  const translate = (language: string, fallback: typeof t): BuilderProps['t'] => (key, parameters) => {
    const values = Object.fromEntries(Object.entries(parameters ?? {}).flatMap(([name, value]) =>
      typeof value === 'string' || typeof value === 'number' ? [[name, value] as const] : []))
    return modules.messages.get(language)?.get(key) ?? modules.messages.get(language.split('-')[0] ?? language)?.get(key)
      ?? fallback(key as Message, values)
  }
  return <Builder title={form.title} backHref={formDetailsPath(id)} draft={draft} registry={registry} fields={fields} validators={validators} transport={transport}
    engineRegistry={modules.engineRegistry} fieldRegistry={modules.fieldRegistry} canEdit={canEdit} canComment={canComment} locale={locale}
    blockLibrary={{ load: loadBlocks, ...(canSaveBlocks && { create: client.createBlock, updateVersion: client.updateBlockVersion }) }}
    {...(canEdit && { draftPreviewHref: formBuilderPreviewPath(id) })}
    {...(canManageDocuments && { printDesignerHref: formDocumentsPath(id) })}
    media={media} scenarioScope={scenarioScope} loadPrintPreview={loadPrintPreview} loadPrintTemplates={loadPrintTemplates}
    {...(canEdit && (canListMembers || canListRoles) && { loadNotificationDirectory })}
    {...(canEdit && tenantPermissions.includes('datasets:manage') && { loadDatasets })}
    {...(lintPlugins?.length && { loadSuggestions })}
    {...(canEdit && panels.kind === 'ready' && panels.value.length > 0 && { panels: panels.value })}
    {...(canEdit && tenantPermissions.includes('ai:use') && { requestAiEdit, requestAiRule, requestAiTranslations, requestAiFormReview })}
    {...(canRead && tenantPermissions.includes('ai:use') && { requestAiChat, loadAiConversation, aiConversations })}
    {...(tenantPermissions.includes('tenant:read') && { aiSettingsHref: '/admin/settings/ai' })}
    canPublish={canPublish && (form.status === 'draft' || form.status === 'published')}
    published={form.currentVersionId !== null}
    {...(canManageLinks && { publicationShareHref: formSharePath(id) })}
    t={translate(locale, t)} translatePreview={language => translate(language, previewI18n[languageOf(language)].t)} />
}
