import { describeSchema, v } from '@oxog/vld'
import type { analyzeForm } from '@wrongform/engine'
import { resolveText, textSchema } from '@wrongform/kernel'
import type { WrongformKernel } from '@wrongform/kernel'
import { enabledFields, enabledFunctions, enabledLocaleFieldData, enabledValidators, engineFields } from '../builder-catalog/contributions.js'

const catalogLabel = v.object({ label: textSchema.exactOptional() })
const aiMetadata = v.object({ description: v.string(), propsHint: v.string().exactOptional() })

function aiDescription(entry: object): string {
  const result = aiMetadata.safeParse('ai' in entry ? entry.ai : undefined)
  if (!result.success) return ''
  const { description, propsHint } = result.data
  return ' ' + JSON.stringify(description) + (propsHint ? ' hint=' + JSON.stringify(propsHint) : '')
}

function schemaDescription(schema: Pick<v.Schema<unknown, unknown, unknown>, 'safeParse' | 'toJSONSchema'>): string {
  // The enabled SDK contributions hold VLD schemas behind the registry's minimal validation interface.
  return describeSchema(schema as v.Schema<unknown, unknown, unknown>)
}

export function prepareBuilderCatalog(registries: WrongformKernel['registries'], enabled: ReadonlySet<string>, locale = 'en') {
  const fields = enabledFields(registries, enabled)
  const functions = enabledFunctions(registries, enabled)
  const validators = enabledValidators(registries, enabled)
  const text = [
    'Field types',
    ...fields.map(({ entry, kind, version, propsSchema }) => {
      const fieldLabel = catalogLabel.safeParse(entry).data?.label
      const label = fieldLabel && resolveText(fieldLabel, locale, 'en')
      const name = label ? ' label=' + JSON.stringify(label) : ''
      return entry.fullName + ' kind=' + kind + ' version=' + version + name
        + aiDescription(entry) + '\n' + schemaDescription(propsSchema)
    }).sort(),
    'WFX functions',
    ...Array.from(functions, ([name, { signature }]) =>
      `${name} ${JSON.stringify({ ...signature, returns: typeof signature.returns === 'function' ? 'unknown' : signature.returns })}`).sort(),
    'Validators',
    ...Array.from(validators, ([id, { entry, kind, paramsSchema, scope }]) =>
      `${id} kind=${kind}${scope ? ' scope=' + scope : ''}${aiDescription(entry)}\n${schemaDescription(paramsSchema)}`).sort(),
  ].join('\n')
  const registry: Parameters<typeof analyzeForm>[1] = {
    fields: engineFields(fields),
    functions: new Map(Array.from(functions, ([name, { signature }]) => [name, signature])),
    validators,
    fieldData: enabledLocaleFieldData(registries, enabled),
  }
  const modelFields = fields.map(({ entry, kind, version, propsSchema }) => ({
    type: entry.fullName, kind, version, propsSchema,
  }))
  return { text, registry, modelFields }
}
