import { emptySchema, newId } from '@wrongform/kernel'
import type { FieldNode, FormSchema, Node } from '@wrongform/builder-core'
import { expect, test } from 'vitest'
import { prepareDigitizedOverlayPlacements } from './overlay-placement.js'

const pages = [{ index: 0, widthPt: 600, heightPt: 800 }, { index: 1, widthPt: 500, heightPt: 900 }]
const bbox = { x: 0.1, y: 0.25, w: 0.5, h: 0.125 }

function field(label: string, key: string, type: FieldNode['type'] = 'core-fields/text'): FieldNode {
  return { id: newId('nd'), kind: 'field', type, typeVersion: 1, key,
    label: { en: label }, props: {}, layout: { span: 12 } }
}

function form(fields: readonly Node[]): FormSchema {
  const blank = emptySchema('en')
  return { ...blank, pages: [{ id: newId('pg'), children: fields.map(({ id }) => id) }],
    nodes: Object.fromEntries(fields.map(node => [node.id, node])) }
}

function source(label: string, type: string, page = 1, inferredType = 'text') {
  return { label, inferredType, target: { type, version: 1 }, origins: [{ page, bbox }], sensitive: false }
}

test('maps normalized corners to the visible PDF page and binds the current key of the same original field', () => {
  const name = field('Applicant name', 'name')
  const confirmed = field('Confirmed', 'confirmed', 'core-fields/checkbox')
  const original = form([name, confirmed])
  const current = form([{ ...name, key: 'respondent', label: { en: 'Updated label' } }, confirmed])
  const result = prepareDigitizedOverlayPlacements(original, current, { sections: [{ items: [
    source('  APPLICANT NAME*', name.type, 2), source('Confirmed', confirmed.type, 1, 'checkbox'),
  ] }] }, pages, 'en')
  expect(result).toMatchObject({ skipped: 0, placements: [
    { page: 1, rect: { xPt: 50, yPt: 225, widthPt: 250, heightPt: 112.5 }, binding: { kind: 'field', key: 'respondent' } },
    { page: 0, rect: { xPt: 60, yPt: 200, widthPt: 300, heightPt: 100 }, binding: { kind: 'check', key: 'confirmed', equals: true, mark: 'check' } },
  ] })
})

test('drops ambiguous, hidden, replaced, and sensitive matches without using their data keys', () => {
  const hidden = { ...field('Hidden field', 'hidden'), print: { hidden: true } }
  const secret = { ...field('Tax identifier', 'secret'), sensitive: true }
  const removed = field('Replaced field', 'removed')
  const duplicateA = field('Duplicate', 'one')
  const duplicateB = field('Duplicate', 'two')
  const noBox = field('Unknown box', 'no_box')
  const original = form([hidden, secret, removed, duplicateA, duplicateB, noBox])
  const current = form([hidden, secret, field('Replaced field', 'other'), duplicateA, duplicateB, noBox])
  const result = prepareDigitizedOverlayPlacements(original, current, { sections: [{ items: [
    source('Hidden field', hidden.type), source('Tax identifier', secret.type), source('Replaced field', removed.type),
    source('Duplicate', duplicateA.type), { ...source('Unknown box', noBox.type), origins: [{ page: 2 }] },
  ] }] }, pages, 'en')
  expect(result).toEqual({ placements: [], skipped: 5 })
})
