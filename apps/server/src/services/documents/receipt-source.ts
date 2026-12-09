import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { formIdSchema } from '../../api/schemas/forms.js'
import { submissionRevisionSchema } from '../submissions/metadata.js'

const receiptSource = v.strictObject({
  formId: formIdSchema, workspaceId: v.string(), revision: submissionRevisionSchema,
  formLocale: v.string().nullable(), defaultTemplateId: v.string().nullable(),
  templatePdfa: v.boolean().nullable().catch(null), tenantPdfa: v.boolean().catch(false),
})

export interface ReceiptPurpose {
  readonly publicDownload: boolean
  readonly emailEventId?: string
}

export async function requireReceiptDocumentSource(tx: SqlExecutor, tenantId: string, sessionId: string, submissionId: string, now: Date, purpose: ReceiptPurpose, authority = tx) {
  const [stored] = await tx.query(`
    SELECT f.id AS "formId", w.id AS "workspaceId", s.revision::text AS revision,
      fv.schema #>> '{settings,defaultLocale}' AS "formLocale", fv.schema #>> '{print,defaultTemplateId}' AS "defaultTemplateId",
      fv.schema #> '{print,pdfa}' AS "templatePdfa", t.settings->'pdfa' AS "tenantPdfa"
    FROM core.submissions s
    JOIN core.respondent_sessions r ON r.tenant_id = s.tenant_id AND r.id = s.session_id AND r.form_id = s.form_id
      AND r.form_version_id = s.form_version_id AND r.link_id = s.link_id AND r.expires_at > $4
    JOIN core.forms f ON f.tenant_id = s.tenant_id AND f.id = s.form_id AND f.deleted_at IS NULL
    JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
    JOIN core.form_versions fv ON fv.tenant_id = s.tenant_id AND fv.form_id = s.form_id AND fv.id = s.form_version_id
    JOIN core.tenants t ON t.id = s.tenant_id AND t.status = 'active'
    WHERE s.tenant_id = $1 AND s.id = $2 AND s.session_id = $3 AND s.deleted_at IS NULL AND s.anonymized_at IS NULL
      AND (($5::boolean AND (jsonb_path_exists(fv.schema, '$.submit.confirmation ? (@.kind == "message" && @.showPdfDownload == true)')
        OR jsonb_path_exists(fv.schema, '$.submit.rules[*].confirmation ? (@.kind == "message" && @.showPdfDownload == true)')))
        OR ($6::boolean AND fv.schema #> '{settings,notifications,respondentReceipt,enabled}' = 'true'::jsonb
          AND fv.schema #> '{settings,notifications,respondentReceipt,includePdf}' = 'true'::jsonb))
    FOR SHARE OF s, r, f, w, t
  `, [tenantId, submissionId, sessionId, now, purpose.publicDownload, purpose.emailEventId !== undefined])
  if (!stored) throw new WfError('submissions.not_found', 'The response receipt was not found')
  const [policy] = authority === tx ? [] : await authority.query(`SELECT settings->'pdfa' AS "tenantPdfa"
    FROM core.tenants WHERE id = $1`, [tenantId])
  return receiptSource.parse({ ...stored, ...policy })
}
