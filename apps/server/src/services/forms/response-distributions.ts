import { v } from '@oxog/vld'
import { nodesInScope } from '@wrongform/builder-core'
import type { FormSchema, NodeId } from '@wrongform/builder-core'
import { analyticsVersionSchema, choicePropsSchema, formAnalyticsResponsesSchema, nodeIdSchema, optionSchema, resolveText, WfError } from '@wrongform/kernel'
import type { SqlExecutor, TenantContentReader, WrongformKernel } from '@wrongform/kernel'
import { formIdSchema } from '../../api/schemas/forms.js'
import { jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { engineFields } from '../builder-catalog/contributions.js'
import { effectivePluginInstallations } from '../plugins/effective-installations.js'
import { minimumGroupSize } from '../submissions/aggregate-compiler.js'
import { readProtectedQueryFields, readSubmissionPublication } from '../submissions/query-catalog.js'
import { requireFormPermission, withFormReadScope } from './form-access.js'
import type { FormScope } from './form-access.js'
import { loadForm } from './form-records.js'

type Kernel = Pick<WrongformKernel, 'events' | 'requests' | 'registries' | 'isCurrentPlugin'>
type Publication = Awaited<ReturnType<typeof readSubmissionPublication>>

interface ChoiceField {
  readonly id: NodeId
  readonly label: string
  readonly path: readonly string[]
  /** Place of the selection inside the answer. Empty when the answer is the selection. */
  readonly member: readonly string[]
  readonly multiple: boolean
  readonly options: readonly { readonly value: string; readonly label: string }[]
}

const selectionFunction = v.object({ selection: v.custom<(props: unknown) => unknown>(value => typeof value === 'function') })
const selectionSchema = v.object({ member: v.string().min(1), multiple: v.boolean(), options: v.array(optionSchema) })

function declaredSelection(contribution: unknown, propsSchema: { safeParse(input: unknown): { success: boolean; data?: unknown } } | undefined, props: unknown) {
  const { selection } = selectionFunction.safeParse(contribution).data ?? {}
  const parsed = selection && propsSchema?.safeParse(props)
  return parsed?.success ? selectionSchema.safeParse(selection?.(parsed.data)).data : undefined
}

function choiceFields({ schema, fields }: Publication, protectedFields: Awaited<ReturnType<typeof readProtectedQueryFields>>, locale: string) {
  const definitions = engineFields(fields)
  const contributions = new Map(fields.map(({ entry }) => [entry.fullName, entry]))
  const fallback = schema.settings.defaultLocale
  const result: ChoiceField[] = []

  function collect(roots: readonly FormSchema['pages'][number]['children'][number][], parents: readonly string[]) {
    for (const node of nodesInScope(schema.nodes, roots)) {
      if (node.kind === 'repeat') {
        collect(node.children, [...parents, node.key])
        continue
      }
      if (node.kind !== 'field' || node.sensitive || node.analytics?.exclude || protectedFields.has(`values.${node.key}`)) continue
      const contribution = contributions.get(node.type)
      const definition = definitions.get(node.type)
      if (!contribution || !('category' in contribution) || contribution.category !== 'choice' || !definition
        || definition.version !== node.typeVersion || ('pii' in contribution && contribution.pii === true)) continue
      const declared = declaredSelection(contribution, definition.propsSchema, node.props)
      const exprType = typeof definition.exprType === 'function' ? definition.exprType(node.props) : definition.exprType
      const multiple = typeof exprType === 'object' && exprType.kind === 'list' && exprType.item === 'string'
      if (!declared && exprType !== 'string' && !multiple) continue
      const props = choicePropsSchema.safeParse(declared ? { options: declared.options }
        : { options: node.props.options, optionsSource: node.props.optionsSource }).data
      if (!props?.options?.length || (props.optionsSource && props.optionsSource.kind !== 'static')) continue
      const options = new Map(props.options.filter(({ value }) => value !== '').map(({ value, label }) => [
        value, { value, label: resolveText(label, locale, fallback) },
      ]))
      if (options.size) result.push({ id: node.id, label: node.label ? resolveText(node.label, locale, fallback) || node.key : node.key,
        path: [...parents, node.key],
        member: declared ? [declared.member] : [], multiple: declared?.multiple ?? multiple, options: [...options.values()] })
    }
  }

  collect(schema.pages.flatMap(page => page.children), [])
  return result
}

const aggregateRows = v.array(v.strictObject({ position: v.number().int().positive(), count: v.number().int().min(0).max(Number.MAX_SAFE_INTEGER) }))

async function readChoices(tx: SqlExecutor, tenantId: string, formId: string, workspaceId: string, versionId: string,
  currentOnly: boolean, field: ChoiceField) {
  await tx.query("SET LOCAL statement_timeout = '5s'")
  const rows = aggregateRows.parse(await tx.query(`
    WITH RECURSIVE scopes AS (
      SELECT s.id AS response_id, s.values AS value, 1 AS depth
      FROM core.submissions s
      JOIN core.forms f ON f.tenant_id = s.tenant_id AND f.id = s.form_id
      JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
      WHERE s.tenant_id = $1 AND s.form_id = $2 AND f.workspace_id = $3 AND s.form_version_id = $4
        AND s.deleted_at IS NULL AND s.anonymized_at IS NULL AND f.deleted_at IS NULL
        AND (NOT $5::boolean OR f.current_version_id = $4)
      UNION ALL
      SELECT scopes.response_id, item, scopes.depth + 1
      FROM scopes CROSS JOIN LATERAL jsonb_array_elements(
        CASE WHEN scopes.depth < cardinality($6::text[]) AND jsonb_typeof(scopes.value -> ($6::text[])[scopes.depth]) = 'array'
          THEN scopes.value -> ($6::text[])[scopes.depth] ELSE '[]'::jsonb END
      ) item
    ), picked AS (
      SELECT answers.response_id, selected AS choice
      FROM (
        SELECT scopes.response_id, scopes.value -> ($6::text[])[scopes.depth] #> $9::text[] AS answer
        FROM scopes WHERE scopes.depth = cardinality($6::text[])
      ) answers CROSS JOIN LATERAL jsonb_array_elements(
        CASE
          WHEN $7::boolean AND jsonb_typeof(answers.answer) = 'array' THEN answers.answer
          WHEN NOT $7::boolean AND jsonb_typeof(answers.answer) = 'string' THEN jsonb_build_array(answers.answer)
          ELSE '[]'::jsonb
        END
      ) selected
    )
    SELECT declared.position::int AS position, count(DISTINCT picked.response_id)::float8 AS count
    FROM jsonb_array_elements($8::text::jsonb) WITH ORDINALITY AS declared(choice, position)
    LEFT JOIN picked ON picked.choice = declared.choice
    GROUP BY declared.position ORDER BY declared.position
  `, [tenantId, formId, workspaceId, versionId, currentOnly, field.path, field.multiple, JSON.stringify(field.options.map(option => option.value)), field.member]))
  const byPosition = new Map(rows.map(({ position, count }) => [position, count]))
  const choices = field.options.map(({ label }, index) => {
    const count = byPosition.get(index + 1) ?? 0
    return { label, count: count >= minimumGroupSize ? count : null }
  })
  if (choices.filter(choice => choice.count === null).length === 1) {
    const visible = choices.filter(choice => choice.count !== null)
    const smallest = visible.reduce<typeof choices[number] | undefined>(
      (selected, choice) => !selected || (choice.count ?? Infinity) < (selected.count ?? Infinity) ? choice : selected, undefined,
    )
    if (smallest) smallest.count = null
  }
  return { fieldId: field.id, multiple: field.multiple, choices }
}

export async function readFormResponseDistribution(tx: SqlExecutor, authority: SqlExecutor, kernel: Kernel, scope: FormScope,
  form: { readonly id: string; readonly workspaceId: string; readonly currentVersionId: string | null }, version: number | null, fieldId: string | null) {
  requireFormPermission(scope, 'submissions:read', form.workspaceId)
  const requested = version === null ? null : analyticsVersionSchema.safeParse(version)
  if (requested && !requested.success) throw new WfError('validation.analytics_version', 'Enter a valid publication number')
  const [row] = await tx.query(`
    SELECT fv.id, fv.version FROM core.form_versions fv
    WHERE fv.tenant_id = $1 AND fv.form_id = $2
      AND CASE WHEN $3::integer IS NULL THEN fv.id = $4 ELSE fv.version = $3 END
  `, [scope.tenantId, form.id, requested?.data ?? null, form.currentVersionId])
  if (!row) {
    if (version !== null || fieldId !== null) throw new WfError('forms.not_found', 'The publication was not found')
    return { version: null, fields: [], distribution: null }
  }
  const edition = v.strictObject({ id: v.string(), version: analyticsVersionSchema }).parse(row)
  const installed = tx === authority ? undefined : await effectivePluginInstallations(authority, scope.tenantId)
  const publication = await readSubmissionPublication(tx, kernel, scope.tenantId, form.id, edition.id, installed)
  const candidates = publication.schema.settings.analytics.enabled
    ? choiceFields(publication, await readProtectedQueryFields(tx, scope.tenantId, form.id), scope.locale) : []
  const selected = fieldId === null ? candidates[0] : candidates.find(({ id }) => id === fieldId)
  if (!selected && fieldId !== null) throw new WfError('forms.not_found', 'The analytics field was not found')
  return {
    version: edition.version, fields: candidates.map(({ id, label }) => ({ id, label })),
    distribution: selected ? await readChoices(tx, scope.tenantId, form.id, form.workspaceId, edition.id, version === null, selected) : null,
  }
}

export function createFormResponseDistributionsRoute(kernel: Kernel, content?: Pick<TenantContentReader, 'read'>): HttpRoute {
  const read = withFormReadScope(kernel, content)
  return {
    path: '/api/v1/forms/{id}/analytics/responses', method: 'get', operationId: 'getFormAnalyticsResponses',
    summary: 'Read masked choice response distributions', authentication: 'required',
    parameters: [
      { in: 'path', name: 'id', required: true, schema: formIdSchema },
      { in: 'query', name: 'version', required: false, schema: v.string().regex(/^[1-9][0-9]{0,9}$/u) },
      { in: 'query', name: 'field', required: false, schema: nodeIdSchema },
    ],
    responses: { 200: { description: 'Choices with privacy-masked counts', schema: formAnalyticsResponsesSchema } },
    async handler({ request, params }) {
      const formId = formIdSchema.parse(params.id)
      const filters = new URL(request.url).searchParams
      if ([...filters.keys()].some(key => key !== 'version' && key !== 'field')) {
        throw new WfError('validation.analytics_filter', 'Only a publication and field can be selected for response distributions')
      }
      const requested = filters.get('version')
      const fieldId = filters.get('field')
      const result = await read(async (tx, scope, authority) => {
        const form = await loadForm(tx, scope, formId, 'analytics:read', false, authority)
        return readFormResponseDistribution(tx, authority, kernel, scope, form, requested === null ? null : Number(requested), fieldId)
      })
      return jsonResponse(formAnalyticsResponsesSchema.parse(result), 200, { 'Cache-Control': 'no-store' })
    },
  }
}
