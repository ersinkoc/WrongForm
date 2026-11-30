import { v } from '@oxog/vld'
import { Checkbox, Field, Textarea } from '@wrongform/ui'
import type { JsonValue, Revision, TenantPlugin, TenantPluginPatch } from '@wrongform/sdk'
import { useState } from 'react'
import { useApi } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { buildPluginConfig, initialPluginField, parsePluginJson, pluginFields } from './plugin-config.js'
import type { PluginFieldDefinition } from './plugin-config.js'
import { ChoiceField, SettingsForm, TextField } from './settings-form.js'
import styles from './settings.module.css'

type Form = Parameters<typeof TextField>[0]['form']
export type PluginEditorMode = 'fields' | 'json' | 'activation'

function JsonField({ form, name, label }: { readonly form: Form; readonly name: string; readonly label: string }) {
  const value = form.getValues()[name]
  return <Field label={label} required>{control => <Textarea {...control} className={styles.jsonEditor} rows={6} spellCheck={false}
    defaultValue={typeof value === 'string' ? value : ''} onChange={event => form.setValue(name, event.currentTarget.value)} />}</Field>
}

function PluginField({ field, form }: { readonly field: PluginFieldDefinition; readonly form: Form }) {
  const { t } = useMessages()
  const overrideKey = `${field.key}-override`
  const [active, setActive] = useState(form.getValues()[overrideKey] === true)
  const label = field.metadata.title ?? field.name
  const options = field.kind === 'boolean' ? [{ value: 'true', label: t('plugins.true') }, { value: 'false', label: t('plugins.false') }]
    : field.metadata.enum?.map((value, index) => ({ value: String(index), label: value === null ? t('plugins.null') : String(value) })) ?? []
  const numeric = field.kind === 'number' || field.kind === 'integer'

  return <fieldset className={styles.pluginField}>
    <legend>{label}</legend>
    {field.metadata.description && <p className={styles.secondary}>{field.metadata.description}</p>}
    <label className={styles.inlineControl}>
      <Checkbox checked={active} aria-label={`${t('plugins.override')} · ${label}`} onCheckedChange={checked => {
        const enabled = checked === true
        form.setValue(overrideKey, enabled)
        setActive(enabled)
      }} />{t('plugins.override')}
    </label>
    {active ? (field.kind === 'enum' || field.kind === 'boolean'
      ? <ChoiceField form={form} name={field.key} label={label} options={options} />
      : field.kind === 'json' ? <JsonField form={form} name={field.key} label={label} />
        : <TextField form={form} name={field.key} label={label} type={numeric ? 'number' : 'text'} required={numeric}
          step={field.kind === 'integer' ? 1 : 'any'} min={field.metadata.minimum} max={field.metadata.maximum} />)
      : <p className={styles.secondary}>{t('plugins.inherited')}</p>}
  </fieldset>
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
      {mode === 'json' && <JsonField form={form} name="configJson" label={t('plugins.json')} />}
      {fields.map(field => <PluginField field={field} form={form} key={field.key} />)}
    </>}
  </SettingsForm>
}
