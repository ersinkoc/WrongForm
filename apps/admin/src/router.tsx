import { useSyncExternalStore } from 'react'
import type { ComponentPropsWithRef } from 'react'

export const homePath = '/admin/'
export const webhooksPath = '/admin/settings/webhooks'
export function webhookEndpointPath(endpoint: string) {
  return webhooksPath + '?' + new URLSearchParams({ endpoint })
}
export function webhookHistoryPath(endpoint: string) {
  return webhookEndpointPath(endpoint) + '&view=deliveries'
}
export function webhookDeliveryPath(endpoint: string, delivery: string) {
  return webhookHistoryPath(endpoint) + '&' + new URLSearchParams({ delivery })
}
export const organizationSettingsPath = '/admin/settings/general'
export const organizationSections = ['general', 'sign-in', 'security', 'data'] as const
export type OrganizationSection = typeof organizationSections[number]
export function organizationSectionPath(section: OrganizationSection) {
  return section === 'general' ? organizationSettingsPath : organizationSettingsPath + '?' + new URLSearchParams({ section })
}
export const myTasksPath = '/admin/tasks'
export const formsPath = '/admin/forms'
export const dashboardsPath = '/admin/dashboards'
export const dashboardDetailPattern = `${dashboardsPath}/:dashboardId`
export function dashboardPath(id: string) { return `${dashboardsPath}/${encodeURIComponent(id)}` }
export const themesPath = '/admin/settings/themes'
export const domainsPath = '/admin/settings/domains'
export const datasetsPath = '/admin/settings/datasets'
export const scriptsPath = '/admin/settings/scripts'
export const accountSecurityPath = '/admin/account/security'
export const formDetailsPattern = `${formsPath}/:formId`
export const formAnalyticsPattern = `${formDetailsPattern}/analytics`
export const formInboxPattern = `${formDetailsPattern}/submissions`
export const formResponseEditPattern = `${formInboxPattern}/:responseId/edit`
export const formDocumentsPattern = `${formDetailsPattern}/documents`
export const formWorkflowsPattern = `${formDetailsPattern}/workflows`
export const formBuilderPattern = `${formDetailsPattern}/builder`
export const formBuilderPreviewPattern = `${formBuilderPattern}/preview`
export function formDetailsPath(formId: string) { return `${formsPath}/${encodeURIComponent(formId)}` }
export function formSharePath(formId: string) { return `${formDetailsPath(formId)}?share=1` }
export function formAnalyticsPath(formId: string) { return `${formDetailsPath(formId)}/analytics` }
export function formInboxPath(formId: string) { return `${formDetailsPath(formId)}/submissions` }
export function formSavedViewPath(formId: string, viewId: string, responseId?: string) {
  return formInboxPath(formId) + '?' + new URLSearchParams({ view: viewId, ...(responseId && { response: responseId }) })
}
export function formResponseEditPath(formId: string, responseId: string) { return `${formInboxPath(formId)}/${encodeURIComponent(responseId)}/edit` }
export function formResponsePath(formId: string, responseId: string, target?: { readonly note?: string; readonly task?: string }) {
  return formInboxPath(formId) + '?' + new URLSearchParams({ response: responseId, ...target })
}
export function formExportPath(formId: string, exportId: string) { return formInboxPath(formId) + '?' + new URLSearchParams({ export: exportId }) }
export function formDocumentsPath(formId: string) { return `${formDetailsPath(formId)}/documents` }
export function formWorkflowsPath(formId: string) { return `${formDetailsPath(formId)}/workflows` }
export function formBuilderPath(formId: string) { return `${formDetailsPath(formId)}/builder` }
export function formBuilderPreviewPath(formId: string) { return `${formBuilderPath(formId)}/preview` }
export const platformHomePath = '/admin/platform'
export const platformSessionsPath = platformHomePath + '/sessions'
export const setupPath = '/admin/setup'

export function adminPath(path: string | null): string {
  if (!path?.startsWith(homePath) || path.includes('\\') || [...path].some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)) return homePath
  const destination = new URL(path, window.location.origin)
  return destination.origin === window.location.origin && destination.pathname.startsWith(homePath)
    ? destination.pathname + destination.search + destination.hash : homePath
}

function currentUrl() { return window.location.pathname + window.location.search + window.location.hash }
function scriptDraftId({ pathname, search }: Pick<URL, 'pathname' | 'search'>): string | null {
  return matchPath(scriptsPath, pathname) ? new URLSearchParams(search).get('script') || null : null
}

function subscribe(listener: () => void) {
  window.addEventListener('popstate', listener)
  window.addEventListener('hashchange', listener)
  return () => { window.removeEventListener('popstate', listener); window.removeEventListener('hashchange', listener) }
}

export function useRoute() { return new URL(useSyncExternalStore(subscribe, currentUrl), window.location.origin) }

export function navigate(path: string, replace = false): void {
  const next = adminPath(path)
  if (next === currentUrl()) return
  const { location } = window
  if (scriptDraftId(location) !== scriptDraftId(new URL(next, location.origin))) {
    // Keep script drafts in their own document so links and history can trigger beforeunload.
    if (replace) location.replace(next)
    else location.assign(next)
    return
  }
  if (replace) window.history.replaceState(null, '', next)
  else window.history.pushState(null, '', next)
  window.dispatchEvent(new PopStateEvent('popstate'))
}

export function replaceAdminDocument(path: string): void {
  const { location, history } = window
  const target = new URL(adminPath(path), location.origin)
  if (target.pathname !== location.pathname || target.search !== location.search) {
    location.replace(target.href)
    return
  }
  if (target.hash !== location.hash) history.replaceState(history.state, '', target)
  location.reload()
}

export function matchPath(pattern: string, pathname: string): Readonly<Record<string, string>> | null {
  const target = pathname.replace(/\/$/u, '').split('/')
  const segments = pattern.replace(/\/$/u, '').split('/')
  if (segments.length !== target.length) return null
  const parameters: [string, string][] = []
  for (const [index, part] of segments.entries()) {
    const value = target[index] ?? ''
    if (part.startsWith(':') && value) {
      try {
        const decoded = decodeURIComponent(value)
        if (decoded.includes('/') || decoded.includes('\\') || decoded.includes('\0')) return null
        parameters.push([part.slice(1), decoded])
      } catch { return null }
    } else if (part !== value) return null
  }
  return Object.fromEntries(parameters)
}

function authEntryPath(path: string, returnTo: string, options?: Readonly<Record<string, string>>) {
  const query = new URLSearchParams(options)
  const destination = new URL(adminPath(returnTo), window.location.origin)
  const target = destination.pathname + destination.search
  if (target !== homePath) query.set('returnTo', target)
  const fragment = destination.hash ? '#' + new URLSearchParams({ returnTo: destination.hash.slice(1) }) : ''
  return `${path}${query.size ? `?${query}` : ''}${fragment}`
}

export function loginPath(returnTo: string = homePath, options?: Readonly<Record<string, string>>) {
  return authEntryPath('/admin/login', returnTo, options)
}

export function setupEntryPath(returnTo: string) {
  return authEntryPath(setupPath, returnTo)
}

export function workAccountLoginPath(tenant: string, returnTo: string) {
  return loginPath(returnTo, { mode: 'work', tenant })
}

export function workAccountTenant(url: URL) {
  const tenant = url.searchParams.get('tenant') ?? ''
  const target = new URL(afterLogin(url), url.origin).pathname
  if (target === platformHomePath || target.startsWith(platformHomePath + '/')) return ''
  const work = url.searchParams.get('mode') === 'work' || url.searchParams.get('oidcError') === '1' || url.searchParams.get('samlError') === '1'
  return work && /^[a-z0-9][a-z0-9-]{1,47}$/u.test(tenant) ? tenant : ''
}

export function organizationSignInMode(url: URL): 'verify' | 'renew' | undefined {
  const mode = url.searchParams.get('verify') === '1' ? 'verify' : url.searchParams.get('renew') === '1' ? 'renew' : undefined
  if (!mode || !/^[a-z0-9][a-z0-9-]{1,47}$/u.test(url.searchParams.get('tenant') ?? '')) return
  const target = new URL(afterLogin(url), url.origin).pathname
  if (target !== platformHomePath && !target.startsWith(platformHomePath + '/')) return mode
}

export function tenantSignInContinuation(code: string | undefined, member: { readonly tenantId: string; readonly tenantSlug: string }, returnTo: string) {
  if (code === 'auth.tenant_sso_required') return { method: 'work', href: workAccountLoginPath(member.tenantSlug, returnTo) } as const
  if (code === 'auth.tenant_mfa_required' || code === 'auth.tenant_session_expired') {
    const target = new URL(adminPath(returnTo), window.location.origin)
    target.searchParams.set('organization', member.tenantId)
    const renewal = code === 'auth.tenant_session_expired'
    return {
      method: renewal ? 'renewal' : 'verification',
      href: loginPath(target.pathname + target.search + target.hash, { [renewal ? 'renew' : 'verify']: '1', tenant: member.tenantSlug }),
    } as const
  }
  return null
}

export function afterLogin(url: URL): string {
  const safe = adminPath(url.searchParams.get('returnTo'))
  const destination = new URL(safe, url.origin)
  const path = destination.pathname
  if (matchPath('/admin/login', path) || matchPath(setupPath, path) || matchPath('/admin/invitations/accept', path)) return homePath
  const fragment = url.hash.startsWith('#returnTo=') ? new URLSearchParams(url.hash.slice(1)).get('returnTo') : null
  return fragment ? adminPath(path + destination.search + '#' + fragment) : safe
}

export function organizationSlug(value: string) {
  const slug = value.trim().toLowerCase()
  return /^[a-z0-9][a-z0-9-]{1,47}$/u.test(slug) ? slug : ''
}

export function localSignInDestination(destination: string, tenant: string): string {
  const slug = organizationSlug(tenant)
  if (!slug) return destination
  const target = new URL(destination, window.location.origin)
  const { pathname } = target
  if (pathname === platformHomePath || pathname.startsWith(platformHomePath + '/') ||
      matchPath(accountSecurityPath, pathname) || target.searchParams.has('organization')) return destination
  target.searchParams.set('organization', slug)
  return target.pathname + target.search + target.hash
}

export function Link({ href, onClick, ...props }: Omit<ComponentPropsWithRef<'a'>, 'href'> & { readonly href: string }) {
  return <a {...props} href={href} onClick={event => {
    onClick?.(event)
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || props.target) return
    event.preventDefault()
    navigate(href)
  }} />
}
