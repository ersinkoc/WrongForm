import { v } from '@oxog/vld'
import { defineFieldType, definePlugin } from '@wrongform/plugin-sdk'
import { createElement, useEffect } from 'react'
import { expect, test } from 'vitest'
import { checkPlugin } from './check.js'
import type { FixtureEntries } from './fixtures.js'

const field = defineFieldType({
  name: 'amount', version: 1, kind: 'field', category: 'basic', icon: 'number',
  label: { en: 'Amount' }, propsSchema: v.strictObject({ minimum: v.number() }), defaultProps: { minimum: 2 },
  valueSchema: props => v.number().min(props.minimum), exprType: 'number', ai: { description: 'Numeric amount' },
})
const plugin = definePlugin({
  id: 'example-render', version: '1.0.0', engine: '>=0.9.0 <2.0.0', trust: 'platform', author: 'Fixture', license: 'MIT',
  displayName: { en: 'Example' }, description: { en: 'Renderer test' }, contributes: ['fields'],
  entries: { server: './server.ts', runtime: './runtime.tsx', builder: './builder.tsx', print: './print.tsx' },
})

test('mounts all modes and tears down effects and DOM globals', async () => {
  const originalWindow = Reflect.get(globalThis, 'window')
  const visited: string[] = []
  const cleanups: string[] = []
  const entries: FixtureEntries = {
    server: ctx => ctx.fields.register(field),
    runtime: ctx => ctx.fields.registerRenderer<{ minimum: number }, number>('amount', ({ mode, node, props, value }) => {
      expect(typeof document.createElement).toBe('function')
      expect(node.type).toBe('example-render/amount')
      expect(value).toBe(2)
      expect(props.minimum).toBe(2)
      useEffect(() => {
        visited.push(mode)
        return () => { cleanups.push(mode) }
      }, [mode])
      return createElement('input', { defaultValue: value ?? 0 })
    }),
    builder: ctx => ctx.fields.registerInspector('amount', () => { visited.push('inspector'); return null }),
    print: ctx => ctx.fields.registerPrinter('amount', () => { visited.push('printer'); return createElement('span', {}, '42') }),
  }
  expect(await checkPlugin(plugin, { entries })).toEqual([])
  expect(visited).toEqual(['fill', 'design', 'readonly', 'inspector', 'printer'])
  expect(cleanups).toEqual(['fill', 'design', 'readonly'])
  expect(Reflect.get(globalThis, 'window')).toBe(originalWindow)
})

test('distinguishes component mount failures by environment', async () => {
  const entries: FixtureEntries = {
    server: ctx => ctx.fields.register(field),
    runtime: ctx => ctx.fields.registerRenderer('other-field', () => 'missing'),
    builder: ctx => ctx.fields.registerInspector('amount', () => { throw new Error('fixture inspector') }),
    print: ctx => ctx.fields.registerPrinter('amount', () => { throw new Error('fixture printer') }),
  }
  expect(await checkPlugin(plugin, { entries })).toEqual([
    expect.objectContaining({ code: 'component.definition_missing', environment: 'runtime', name: 'other-field' }),
    expect.objectContaining({ code: 'component.render_failed', environment: 'builder', name: 'amount' }),
    expect.objectContaining({ code: 'component.render_failed', environment: 'print', name: 'amount' }),
  ])
})
