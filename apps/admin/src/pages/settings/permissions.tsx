import { Checkbox } from '@wrongform/ui'
import type { Message } from '../../i18n.js'
import { useMessages } from '../../i18n.js'
import styles from './settings.module.css'

interface PermissionGroup { readonly title: Message; readonly permissions: Readonly<Record<string, Message>> }

const permissionGroups: readonly PermissionGroup[] = [
  { title: 'permissionGroup.forms', permissions: {
    'forms:read': 'permission.forms.read',
    'forms:create': 'permission.forms.create',
    'forms:edit': 'permission.forms.edit',
    'forms:publish': 'permission.forms.publish',
    'forms:delete': 'permission.forms.delete',
    'forms:comment': 'permission.forms.comment',
    'links:manage': 'permission.links.manage',
    'blocks:manage': 'permission.blocks.manage',
    'themes:manage': 'permission.themes.manage',
  } },
  { title: 'permissionGroup.responses', permissions: {
    'submissions:read': 'permission.submissions.read',
    'submissions:read_sensitive': 'permission.submissions.read_sensitive',
    'submissions:edit': 'permission.submissions.edit',
    'submissions:comment': 'permission.submissions.comment',
    'submissions:delete': 'permission.submissions.delete',
    'submissions:export': 'permission.submissions.export',
  } },
  { title: 'permissionGroup.documents', permissions: {
    'documents:read': 'permission.documents.read',
    'documents:generate': 'permission.documents.generate',
    'documents:manage': 'permission.documents.manage',
    'analytics:read': 'permission.analytics.read',
    'analytics:manage': 'permission.analytics.manage',
  } },
  { title: 'permissionGroup.automation', permissions: {
    'workflows:manage': 'permission.workflows.manage',
    'datasets:manage': 'permission.datasets.manage',
    'webhooks:manage': 'permission.webhooks.manage',
    'apikeys:manage': 'permission.apikeys.manage',
    'plugins:read': 'permission.plugins.read',
    'plugins:manage': 'permission.plugins.manage',
    'ai:use': 'permission.ai.use',
  } },
  { title: 'permissionGroup.organization', permissions: {
    'tenant:read': 'permission.tenant.read',
    'tenant:manage': 'permission.tenant.manage',
    'members:manage': 'permission.members.manage',
    'roles:manage': 'permission.roles.manage',
    'workspaces:manage': 'permission.workspaces.manage',
    'domains:manage': 'permission.domains.manage',
    'audit:read': 'permission.audit.read',
    'gdpr:manage': 'permission.gdpr.manage',
  } },
]
const known = new Set(permissionGroups.flatMap(group => Object.keys(group.permissions)))

/** Sorts permissions into groups. A permission without a description stays visible by its code. */
function useGroups(permissions: readonly string[]) {
  const { t } = useMessages()
  const held = new Set(permissions)
  const groups = permissionGroups.map(group => ({ title: t(group.title), items: Object.entries(group.permissions)
    .filter(([code]) => held.has(code)).map(([code, name]) => ({ code, name: t(name) })) }))
  const other = [...held].filter(code => !known.has(code)).map(code => ({ code, name: code }))
  return [...groups, { title: t('permissionGroup.other'), items: other }].filter(group => group.items.length > 0)
}

export function PermissionSummary({ permissions }: { readonly permissions: readonly string[] }) {
  const { t } = useMessages()
  const groups = useGroups(permissions)
  if (!groups.length) return t('app.none')
  return <details className={styles.permissionSummary}>
    <summary>{t('roles.permissionCount', { count: permissions.length })}</summary>
    <dl>{groups.map(({ title, items }) => <div key={title}><dt>{title}</dt><dd>{items.map(item => item.name).join(', ')}</dd></div>)}</dl>
  </details>
}

export function PermissionChoices({ label, options, initial, onChange }: {
  readonly label: string; readonly options: readonly string[]; readonly initial: readonly string[]
  readonly onChange: (permission: string, checked: boolean) => void
}) {
  const groups = useGroups(options)
  return <fieldset className={styles.permissions}><legend>{label}</legend>
    {groups.map(({ title, items }) => <div key={title} role="group" aria-label={title} className={styles.permissionGroup}>
      <p aria-hidden="true">{title}</p>
      {items.map(({ code, name }) => <label key={code}>
        <Checkbox defaultChecked={initial.includes(code)} onCheckedChange={checked => onChange(code, checked === true)} />
        <span>{name}{name !== code && <> <code>{code}</code></>}</span>
      </label>)}
    </div>)}
  </fieldset>
}
