import type { PluginManifest } from '@wrongform/plugin-sdk'
import { describe, expect, test } from 'vitest'
import { checkPlugin } from './check.js'
import type { FixtureOptions } from './fixtures.js'

export function runConformance(plugin: PluginManifest, options: FixtureOptions = {}): void {
  describe(`conformance ${plugin.id}`, () => {
    test('satisfies the plugin contract', async () => {
      expect(await checkPlugin(plugin, options)).toEqual([])
    })
  })
}
