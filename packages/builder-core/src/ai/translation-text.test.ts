import { expect, test } from 'vitest'
import { translationTextIssues } from './translation-text.js'

test('accepts localized labels and sentence order while preserving repeated tokens', () => {
  const source = 'Welcome {{ user }}, [read more](https://example.test/guide?a=1#notes) before {{ date }}. {{ user }}'
  const translated = '{{date}} öncesinde [ayrıntıları okuyun](https://example.test/guide?a=1#notes), {{user}}. {{ user }}'
  expect(translationTextIssues(source, translated)).toEqual([])
  expect(translationTextIssues('Good morning', 'Günaydın')).toEqual([])
})

test('reports missing, added and changed interpolation including quoted closing braces', () => {
  const source = `Hello {{ concat('}}', user) }} {{ user }}`
  expect(translationTextIssues(source, `{{user}} Merhaba {{ concat('}}', user) }}`)).toEqual([])
  expect(translationTextIssues(source, `{{user}} Merhaba {{ concat('}}', account) }}`)).toEqual(['translation.interpolations_changed'])
  expect(translationTextIssues('Hello {{ user }} {{ user }}', 'Merhaba {{ user }}')).toEqual(['translation.interpolations_changed'])
  expect(translationTextIssues('Good morning', 'Günaydın {{ unexpected }}')).toEqual(['translation.interpolations_changed'])
  expect(translationTextIssues('Hello {{user}}', 'Merhaba {{user')).toEqual(['translation.interpolations_changed'])
})

test('compares exact link destinations and their multiplicity without tying them to word order', () => {
  const source = '[First](#start) [Second](https://example.test/r/{{id}}) [Again](#start)'
  expect(translationTextIssues(source, '[İkinci](https://example.test/r/{{id}}) [Birinci](#start) [Tekrar](#start)')).toEqual([])
  expect(translationTextIssues(source, '[İkinci](https://example.test/R/{{id}}) [Birinci](#start)')).toEqual(['translation.link_targets_changed'])
  expect(translationTextIssues('Learn more', '[Daha fazla](#start)')).toEqual(['translation.link_targets_changed'])
  expect(translationTextIssues('[Read](https://example.test?a=%20)', '[Oku](https://example.test?a=+)')).toEqual(['translation.link_targets_changed'])
  expect(translationTextIssues('[Read](https://example.test/r/{{id}})', '[Oku](https://example.test/r/{{ref}})'))
    .toEqual(['translation.interpolations_changed', 'translation.link_targets_changed'])
})

test('protects links whose destinations contain spaced or nested WFX expressions', () => {
  const existing = '[Read](https://example.test/r/{{ concat("}}", id) }}#top)'
  expect(translationTextIssues(existing, '[Oku](https://example.test/r/{{concat("}}", id)}}#top)')).toEqual([])
  expect(translationTextIssues(existing, '[Oku](https://example.test/other/{{ concat("}}", id) }}#top)'))
    .toEqual(['translation.link_targets_changed'])
  expect(translationTextIssues('[Read](https://example.test/r/{{ id }}#top)', '[Oku](https://example.test/r/{{ id }}#bottom)'))
    .toEqual(['translation.link_targets_changed'])
})
