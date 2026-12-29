import { v } from '@oxog/vld'
import { Checkbox, Field, Input, Select, Textarea } from '@wrongform/ui'
import type { JsonValue, Revision, TenantPlugin, TenantPluginPatch } from '@wrongform/sdk'
import { useApi } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { buildPluginConfig, initialPluginField, parsePluginJson, pluginFields, settingText } from './plugin-config.js'
import type { PluginFieldDefinition } from './plugin-config.js'
import { SettingsForm } from './settings-form.js'
import styles from './settings.module.css'

type Form = Parameters<Parameters<typeof SettingsForm>[0]['children']>[0]
export type PluginEditorMode = 'fields' | 'json' | 'activation'

function JsonField({ form, name, label, description, required = false, onEdit }: {
  readonly form: Form; readonly name: string; readonly label: string; readonly description?: string; readonly required?: boolean
  readonly onEdit?: (value: string) => void
}) {
  const value = form.getValues()[name]
  return <Field label={label} description={description} required={required}>{control => <Textarea {...control} className={styles.jsonEditor} rows={6}
    spellCheck={false} defaultValue={typeof value === 'string' ? value : ''} onChange={event => {
      form.setValue(name, event.currentTarget.value)
      onEdit?.(event.currentTarget.value)
    }} />}</Field>
}

const inheritedChoice = 'inherited'

/** A setting that the organization leaves empty keeps its default or inherited value. */
function PluginField({ field, form }: { readonly field: PluginFieldDefinition; readonly form: Form }) {
  const { t, locale } = useMessages()
  const overrideKey = `${field.key}-override`
  const { label, help, option } = settingText(field, locale)
  const { default: fallback, minimum, maximum } = field.metadata
  const text = (value: JsonValue) => typeof value === 'boolean' ? t(value ? 'plugins.true' : 'plugins.false') : value === null ? t('plugins.null')
    : typeof value === 'object' ? JSON.stringify(value) : option(value)
  const choice = field.kind === 'enum' || field.kind === 'boolean'
  const description = [help, fallback !== undefined && fallback !== '' && t('plugins.defaultHint', { value: text(fallback) })].filter(Boolean).join(' ')
  const stored = form.getValues()[field.key]
  const initial = typeof stored === 'string' ? stored : ''
  const edit = (value: string, overridden: boolean) => {
    form.setValue(field.key, value)
    form.setValue(overrideKey, overridden)
  }

  if (choice) {
    const values = field.kind === 'boolean' ? [true, false].map(value => ({ value: String(value), label: text(value) }))
      : field.metadata.enum?.map((value, index) => ({ value: String(index), label: text(value) })) ?? []
    return <Field label={label} description={description}>{control => <Select triggerProps={control} name={field.key}
      defaultValue={form.getValues()[overrideKey] === true ? initial : inheritedChoice}
      options={[{ value: inheritedChoice, label: t('plugins.defaultValue') }, ...values]}
      onValueChange={value => edit(value === inheritedChoice ? '' : value, value !== inheritedChoice)} />}</Field>
  }
  if (field.kind === 'json') return <JsonField form={form} name={field.key} label={label} description={description}
    onEdit={value => edit(value, value.trim() !== '')} />
  const numeric = field.kind !== 'string'
  return <Field label={label} description={description}>{control => <Input {...control} name={field.key} type={numeric ? 'number' : 'text'}
    step={numeric ? field.kind === 'integer' ? 1 : 'any' : undefined} min={minimum} max={maximum} defaultValue={initial}
    // A number that the browser cannot read also has an empty value. It must stay an error.
    onChange={({ currentTarget }) => edit(currentTarget.value, currentTarget.value !== '' || currentTarget.validity.badInput)} />}</Field>
}

const normalized = v.object({ enabled: v.boolean(), config: v.record(v.json<JsonValue>()).exactOptional() })

export function PluginConfigEditor({ record, mode, done }: {
  readonly record: Revision<TenantPlugin>; readonly mode: PluginEditorMode; readonly done: () => void
}) {
  const client = useApi()
  const { t } = useMessages()
  const plugin = record.value
  const fields = mode === 'fields' && plugin.configSchema ? pluginFields(plugin.configSchema, plugin.config) : []
  const settings = Object.fromEntries(fields.flatMap(field => [
    [`${field.key}-override`, Object.hasOwn(plugin.config, field.name)], [field.key, initialPluginField(field, plugin.config[field.name])],
  ]))
  const schema = v.record(v.unknown()).transform(draft => ({
    enabled: draft.enabled,
    ...(mode === 'fields' && { config: buildPluginConfig(fields, plugin.config, draft) }),
    ...(mode === 'json' && { config: parsePluginJson(draft.configJson) }),
  })).pipe(normalized)

  return <SettingsForm initial={{ ...settings, enabled: plugin.configuredEnabled, configJson: JSON.stringify(plugin.config, null, 2) }}
    schema={schema} save={async ({ enabled, config }) => {
      const patch: TenantPluginPatch = config === undefined ? { enabled }
        : { config, ...(enabled !== plugin.configuredEnabled && { enabled }) }
      await client.updatePlugin(plugin.id, patch, record.etag)
      done()
    }}>
    {form => <>
      <label className={styles.inlineControl}>
        <Checkbox defaultChecked={plugin.configuredEnabled} onCheckedChange={checked => form.setValue('enabled', checked === true)} />
        {t('plugins.preference')}
      </label>
      {mode === 'json' && <JsonField form={form} name="configJson" label={t('plugins.json')} required />}
      {fields.length > 0 && <p className={styles.secondary}>{t('plugins.inheritedHelp')}</p>}
      {fields.map(field => <PluginField field={field} form={form} key={field.key} />)}
    </>}
  </SettingsForm>
}
