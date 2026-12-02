import { expect, test, vi } from 'vitest'
import { paragraphParts } from './paragraph.js'

test('formats authored Markdown and inserts the evaluated expression as plain text', () => {
  const evaluate = vi.fn(() => '*8*')
  const parts = paragraphParts('**Total: {{ amount * 2 }}** and *done*\n[Guide](https://example.test/guide)', evaluate)
  expect(evaluate).toHaveBeenCalledExactlyOnceWith('amount * 2')
  expect(parts).toMatchObject([
    { kind: 'strong', text: 'Total: *8*' }, { kind: 'text', text: ' and ' }, { kind: 'emphasis', text: 'done' },
    { kind: 'text', text: '\n' }, { kind: 'link', text: 'Guide', href: 'https://example.test/guide' },
  ])
})

test('keeps links with variable or non-web destinations in the text', () => {
  const parts = paragraphParts('Read {{ name }}. [Runtime]({{ destination }}) and [Mail](mailto:team@example.test).', source =>
    source === 'name' ? '**Ada**' : 'https://example.test/variable')
  expect(parts).toEqual([{ kind: 'text', at: 0,
    text: 'Read **Ada**. [Runtime](https://example.test/variable) and [Mail](mailto:team@example.test).' }])
})
