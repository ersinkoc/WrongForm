import { createHash } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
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

export async function loadFixtureEntry(directory: string, path: string): Promise<unknown> {
  const root = await realpath(directory)
  const file = await realpath(resolve(root, path))
  const local = relative(root, file)
  if (local === '..' || local.startsWith(`..${sep}`) || isAbsolute(local)) {
    throw new WfError('plugin.artifact_outside_package', 'Plugin entry must stay in its source package')
  }
  const module: unknown = await import(/* @vite-ignore */ pathToFileURL(file).href)
  return typeof module === 'object' && module !== null && 'default' in module ? module.default : undefined
}

export function requireFixtureSetup(setup: unknown): (context: object) => unknown {
  if (typeof setup !== 'function') throw new WfError('plugin.invalid_entry', 'Plugin entry must export a setup function')
  return context => setup(context)
}
