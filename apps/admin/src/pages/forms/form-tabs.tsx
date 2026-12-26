import { useWorkspacePermission } from '../../api.js'
import styles from '../../app.module.css'
import { useMessages } from '../../i18n.js'
import { formAnalyticsPath, formDetailsPath, formInboxPath, formWorkflowsPath, Link } from '../../router.js'

/** Links the pages of one form. Without a workspace, a permission in any workspace shows the link. */
export function FormTabs({ formId, workspaceId, current, published = true }: {
  readonly formId: string
  readonly workspaceId?: string | undefined
  readonly current: 'details' | 'responses' | 'analytics' | 'workflows'
  readonly published?: boolean
}) {
  const { t } = useMessages()
  const details = useWorkspacePermission('forms:read', workspaceId)
  const responses = useWorkspacePermission('submissions:read', workspaceId)
  const analytics = useWorkspacePermission('analytics:read', workspaceId)
  const workflows = useWorkspacePermission('workflows:manage', workspaceId)
  const tabs = [
    { key: 'details', label: 'forms.detailsTab', href: formDetailsPath(formId), shown: details },
    { key: 'responses', label: 'inbox.title', href: formInboxPath(formId), shown: responses },
    { key: 'analytics', label: 'analytics.title', href: formAnalyticsPath(formId), shown: analytics && published },
    { key: 'workflows', label: 'workflows.title', href: formWorkflowsPath(formId), shown: workflows },
  ] as const
  return <nav className={styles.formTabs} aria-label={t('forms.pages')}>
    {tabs.map(({ key, label, href, shown }) => (shown || key === current) && <Link key={key} href={href}
      aria-current={key === current ? 'page' : undefined}>{t(label)}</Link>)}
  </nav>
}
