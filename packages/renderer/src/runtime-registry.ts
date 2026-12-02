import type { EngineRegistry, EngineValidator, ExprFunctionDef } from '@wrongform/engine'
import { localeFieldData } from '@wrongform/plugin-sdk/client'
import type { AddressFormatDef, FieldTypeDef, LocaleFieldData, PhoneMetaDef, PluginSetup, RuntimeContext, ValidatorDef } from '@wrongform/plugin-sdk/client'
import { createClientFieldRegistry } from './registry-client.js'

interface RuntimeEntry {
  readonly pluginId: string
  readonly setup: PluginSetup<RuntimeContext>
}

export async function createRuntimeRegistry(entries: readonly RuntimeEntry[]) {
  const fieldData: Partial<LocaleFieldData> = {}
  const localeEntries: { pluginId: string; contribution: AddressFormatDef | PhoneMetaDef }[] = []
  const fieldRegistry = createClientFieldRegistry(fieldData)
  const fields = new Map<string, FieldTypeDef<unknown, unknown>>()
  const validators = new Map<string, EngineValidator>()
  const functions = new Map<string, ExprFunctionDef>()
  const messages = new Map<string, Map<string, string>>()

  for (const { pluginId, setup } of entries) {
    const registered = fieldRegistry.fields(pluginId)
    await setup({
      fields: {
        ...registered,
        register<Props, Value>(definition: FieldTypeDef<Props, Value>) {
          registered.register(definition)
          fields.set(`${pluginId}/${definition.name}`, definition as FieldTypeDef<unknown, unknown>)
        },
      },
      validators: { register<Params>(definition: ValidatorDef<Params>) {
        validators.set(`${pluginId}/${definition.name}`, definition as ValidatorDef<unknown>)
      } },
      functions: { register(definition) {
        const name = pluginId === 'core-functions' || definition.name.includes('.') ? definition.name
          : `${pluginId.replaceAll('-', '_')}.${definition.name}`
        functions.set(name, definition)
      } },
      locales: {
        registerMessages(locale, values) {
          const current = messages.get(locale) ?? new Map()
          for (const [key, value] of Object.entries(values)) current.set(key, value)
          messages.set(locale, current)
        },
        registerAddressFormat(contribution) { localeEntries.push({ pluginId, contribution }) },
        registerPhoneMeta(contribution) { localeEntries.push({ pluginId, contribution }) },
      },
      paymentProviders: { register() {} },
    })
  }
  Object.assign(fieldData, localeFieldData(localeEntries))
  Object.freeze(fieldData)
  const engineRegistry: EngineRegistry = { fields, functions, validators, fieldData }
  return { fieldRegistry, fields, engineRegistry, messages }
}
