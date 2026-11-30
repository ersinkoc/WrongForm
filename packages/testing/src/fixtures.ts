import { createHash } from 'node:crypto'
import { kernelVersion, pluginEntryNames, prepareSourceManifest, satisfiesVersionRange, WfError } from '@wrongform/kernel'
import type {
  BuilderContext, PluginEntry, PluginManifest, PluginSetup, PrintContext, RuntimeContext, ServerContext,
} from '@wrongform/plugin-sdk'

export interface FixtureEntries {
  readonly server?: PluginSetup<ServerContext>
  readonly runtime?: PluginSetup<RuntimeContext>
  readonly builder?: PluginSetup<BuilderContext>
  readonly print?: PluginSetup<PrintContext>
}

export interface FixtureOptions {
  readonly entries?: FixtureEntries
  readonly directory?: string
  readonly engineVersion?: string
  readonly approvedPermissions?: ReadonlySet<string>
  readonly platformConfig?: unknown
  readonly fieldValues?: Readonly<Record<string, readonly unknown[]>>
  readonly previousFieldProps?: Readonly<Record<string, Readonly<Record<number, unknown>>>>
  readonly validatorInputs?: Readonly<Record<string, { readonly value: unknown; readonly params: unknown }>>
}

export function prepareFixtureManifest(plugin: PluginManifest, engineVersion = kernelVersion) {
  const integrity = Object.fromEntries(pluginEntryNames
    .filter(name => typeof plugin.entries?.[name] === 'string')
    .map((name: PluginEntry) => [name, `sha256-${createHash('sha256').update(name).digest('base64')}`]))
  const result = prepareSourceManifest(plugin, integrity)
  if (!satisfiesVersionRange(engineVersion, result.manifest.engine)) {
    throw new WfError('plugin.engine_incompatible', 'The source plugin requires a different kernel version')
  }
  return result
}
