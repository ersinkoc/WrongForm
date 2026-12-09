import { WfError } from '@wrongform/kernel'
import type { SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import { storedTenantSettings } from '../../api/schemas/tenant-settings.js'
import { canonicalJsonHash } from '../canonical-json.js'
import { publishedDatasetRevisions } from '../datasets/respondent-options.js'
import type { StoredRespondent } from '../respondent/session-access.js'
import { pinnedSubmissionPlugins } from './submission-engine.js'

export async function publishedValidationScope(tx: SqlExecutor, respondent: StoredRespondent, kernel: Pick<WrongformKernel, 'isCurrentPlugin'>, authority = tx) {
  const [tenant] = await authority.query('SELECT settings FROM core.tenants WHERE id = $1 AND status = $2', [respondent.link.tenantId, 'active'])
  if (!tenant) throw new WfError('link.closed', 'The form is not accepting responses')
  const { timezone } = storedTenantSettings.parse(tenant.settings)
  const enabled = await pinnedSubmissionPlugins(authority, respondent, kernel)
  const { verified, session, form } = respondent
  const datasets = await publishedDatasetRevisions(tx, respondent.link.tenantId, form.schema)
  const stamp = canonicalJsonHash({ datasets, timezone, verified, locale: session.locale, nowAnchor: session.nowAnchor,
    lock: form.pluginLock, scripts: respondent.scriptLock ?? {}, versionId: form.versionId, title: form.title, values: session.initialValues, lockedKeys: session.lockedKeys, context: session.linkContext })
  return { respondent, timezone, enabled, stamp, datasets }
}
