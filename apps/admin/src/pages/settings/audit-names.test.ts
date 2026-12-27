import { readFile } from 'node:fs/promises'
import { expect, test } from 'vitest'
import { auditActionName, auditActions, auditSubjectName } from './audit-names.js'

test('names every core event in both languages', async () => {
  const catalog = await readFile(new URL('../../../../../packages/kernel/src/events/catalog.ts', import.meta.url), 'utf8')
  const events = [...catalog.matchAll(/^ {2}'([a-z_]+(?:\.[a-z_]+)+)':/gmu)].flatMap(([, name]) => name && !name.startsWith('core.') ? [name] : [])
  expect(events.length).toBeGreaterThan(80)
  expect(events.filter(event => !Object.hasOwn(auditActions, event))).toEqual([])
  expect(Object.values(auditActions).flat().every(name => name.trim() === name && name.length > 0)).toBe(true)
})

test('keeps unknown codes and marks internal steps', () => {
  expect(auditActionName('member.joined', 'tr')).toBe('Üye katıldı')
  expect(auditActionName('core.export_requested', 'en')).toBe('Internal system step')
  expect(auditActionName('sample-plugin.item.saved', 'en')).toBe('sample-plugin.item.saved')
  expect(auditActionName('constructor', 'en')).toBe('constructor')
  expect([auditSubjectName('membership', 'tr'), auditSubjectName('sample', 'tr')]).toEqual(['Üye', 'sample'])
})
