import { v } from '@oxog/vld'
import { checkStructural, emptySchema, formSchema, layoutSchema, newId, WfError } from '@wrongform/kernel'
import type { Node, FormSchema } from '@wrongform/builder-core'
import type { SqlExecutor } from '@wrongform/kernel'
import complaint from '../../../seeds/templates/customer-complaint.json' with { type: 'json' }
import satisfaction from '../../../seeds/templates/customer-satisfaction.json' with { type: 'json' }
import event from '../../../seeds/templates/event-registration.json' with { type: 'json' }
import expense from '../../../seeds/templates/expense-report.json' with { type: 'json' }
import job from '../../../seeds/templates/job-application.json' with { type: 'json' }
import leave from '../../../seeds/templates/leave-request.json' with { type: 'json' }
import privacy from '../../../seeds/templates/privacy-request.json' with { type: 'json' }
import purchase from '../../../seeds/templates/purchase-request.json' with { type: 'json' }
import safety from '../../../seeds/templates/safety-inspection.json' with { type: 'json' }
import supplier from '../../../seeds/templates/supplier-registration.json' with { type: 'json' }

const languages = ['en', 'tr'] as const
const bilingual = v.strictObject({ en: v.string().min(1), tr: v.string().min(1) })
const fieldRecipe = v.strictObject({
  key: v.string().min(1).max(64),
  type: v.string().regex(/^[a-z][a-z0-9-]*$/u),
  label: bilingual,
  span: layoutSchema.shape.span,
  props: v.json(v.record(v.unknown())).exactOptional(),
  help: bilingual.exactOptional(), required: v.boolean().exactOptional(), sensitive: v.boolean().exactOptional(),
  visible: v.string().min(1).max(2_000).exactOptional(),
})
const recipeSchema = v.strictObject({
  id: v.string().regex(/^[a-z]+(?:-[a-z]+)*$/u), name: bilingual, category: v.enum(['people', 'finance', 'service', 'operations']),
  pages: v.array(v.strictObject({ title: bilingual, description: bilingual, fields: v.array(fieldRecipe).min(1) })).min(1),
})
type Recipe = v.infer<typeof recipeSchema>
const recipes = [complaint, satisfaction, event, expense, job, leave, privacy, purchase, safety, supplier].map(input => recipeSchema.parse(input))

function templateSchema(recipe: Recipe): FormSchema {
  const base = emptySchema('en')
  const translations = emptySchema('tr')
  const statuses = base.settings.statuses.map((status, index) => ({
    ...status, label: { ...status.label, ...translations.settings.statuses[index]?.label },
  }))
  const nodes: FormSchema['nodes'] = {}
  const pages = recipe.pages.map(({ title, description, fields }) => {
    const children = fields.map(({ type, span, key, props = {}, visible, required, sensitive, label, help }) => {
      const id = newId('nd')
      const field = {
        id, kind: 'field', type: `core-fields/${type}`, typeVersion: 1, key, props, label, layout: { span },
        ...(help && { help }), ...(sensitive !== undefined && { sensitive }),
        ...((visible !== undefined || required !== undefined) && { logic: { ...(visible !== undefined && { visible }), ...(required !== undefined && { required }) } }),
      } satisfies Node
      nodes[id] = field
      return id
    })
    return { id: newId('pg'), title, description, children }
  })
  return formSchema.parse({
    ...base, nodes, pages, settings: {
      ...base.settings, statuses, locales: [...languages],
      ...(pages.length > 1 && { mode: 'wizard', wizard: { progress: 'steps', allowBack: true, validateOnNext: true, summaryPage: false } }),
    }, submit: { confirmation: {
      kind: 'message', title: { en: 'Thank you', tr: 'Teşekkürler' }, body: { en: '', tr: '' }, showPdfDownload: false, showEditLink: false,
    } },
  })
}

export async function seedSystemTemplates(sql: SqlExecutor): Promise<void> {
  const records = recipes.flatMap(recipe => {
    const base = templateSchema(recipe)
    return languages.map(locale => {
      const schema = { ...base, settings: { ...base.settings, defaultLocale: locale } }
      if (checkStructural(schema).length) throw new WfError('templates.invalid_seed', `Invalid system template ${recipe.id}`)
      return { id: `tpl_system_${recipe.id}_${locale}`, name: recipe.name[locale], category: recipe.category, locale, schema }
    })
  })
  await sql.query(`
    INSERT INTO core.templates (id, tenant_id, name, category, locale, schema)
    SELECT id, NULL, name, category, locale, schema FROM jsonb_to_recordset($1::jsonb->'records')
      AS seed(id text, name text, category text, locale text, schema jsonb)
    ORDER BY id ON CONFLICT (id) DO NOTHING
  `, [{ records }])
}
