import { readFileSync } from 'node:fs'
import { v } from '@oxog/vld'
import { expect, test } from 'vitest'
import { guides } from './guide-content.js'
import { guideHref, searchGuides, validateGuideLinks } from './guide-index.js'

test('resolves guide fragments and validates repository paths without accepting traversal', () => {
  expect(validateGuideLinks(guides)).toContain('docs/operations/self-hosting.md')
  const first = guides[0]
  if (!first) throw new Error('The handbook has no start guide')
  const fixture = (target: '#missing' | 'repo:../private.md') => [{ ...first, sections: [{
    id: 'example', title: first.title, links: [{ target, label: first.title }],
  }] }]
  expect(() => validateGuideLinks(fixture('#missing'))).toThrow('Unknown guide link: #missing')
  expect(() => validateGuideLinks(fixture('repo:../private.md'))).toThrow('Invalid guide source')
  expect(() => validateGuideLinks([first, first])).toThrow('Invalid or duplicate guide anchor')
  expect(guideHref('./api.html', 'tr')).toBe('./api.html?lang=tr')
  expect(guideHref('#forms/create', 'tr')).toBe('#guide/forms/create')
})

test('searches guide content in the selected language and accepts unaccented Turkish queries', () => {
  expect(searchGuides(guides, 'postgresql ingress', 'en').map(guide => guide.id)).toEqual(['deployment'])
  expect(searchGuides(guides, 'kurulus girisi', 'tr').map(guide => guide.id)).toContain('getting-started')
  expect(searchGuides(guides, 'postgresql ingress', 'tr').map(guide => guide.id)).toEqual(['deployment'])
  expect(searchGuides(guides, 'emitenta', 'en')).toEqual([])
})

test.each(['en', 'tr'] as const)('quotes only screen labels that the %s administration panel shows', locale => {
  const catalog = v.record(v.string(), v.string()).parse(
    JSON.parse(readFileSync(new URL(`../../admin/locales/${locale}.json`, import.meta.url), 'utf8')))
  const labels = new Set(Object.values(catalog))
  const quoted = guides.flatMap(guide => guide.sections)
    .flatMap(section => [...section.paragraphs?.[locale] ?? [], ...section.steps?.[locale] ?? []])
    .flatMap(body => [...body.matchAll(/“([^”]+)”/gu)].map(match => match[1] ?? ''))
  expect(quoted.length).toBeGreaterThan(40)
  expect(quoted.filter(label => !labels.has(label))).toEqual([])
})
