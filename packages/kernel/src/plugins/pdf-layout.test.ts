import { v } from '@oxog/vld'
import { expect, test, vi } from 'vitest'
import { bindPdfLayout } from './pdf-layout.js'

const definitionSchema = v.strictObject({ text: v.string().min(1) })
const baseLayout = {
  name: 'designed', definitionSchema,
  plan: () => ({ publishedFileIds: [], tenantLogo: false, verification: false }),
  render: () => ({
    html: '<p>Fixture</p>', paper: 'A4' as const, orientation: 'portrait' as const,
    marginsMm: { top: 10, bottom: 10, left: 10, right: 10 }, assets: {},
  }),
}

test('validates input and retains the lifecycle guard for optional publication checks', () => {
  const validatePublication = vi.fn(({ text }: v.infer<typeof definitionSchema>) => text !== 'Incomplete')
  let active = true
  const requireActive = () => {
    if (!active) throw new Error('Layout is inactive')
  }
  expect(bindPdfLayout(baseLayout, requireActive).validatePublication).toBeUndefined()
  const layout = bindPdfLayout({ ...baseLayout, validatePublication }, requireActive)
  expect(() => layout.validatePublication?.({ text: '' })).toThrow()
  expect(validatePublication).not.toHaveBeenCalled()
  expect(layout.validatePublication?.({ text: 'Ready' })).toBe(true)
  expect(layout.validatePublication?.({ text: 'Incomplete' })).toBe(false)
  active = false
  expect(() => layout.validatePublication?.({ text: 'Ready' })).toThrow('Layout is inactive')
  expect(validatePublication).toHaveBeenCalledTimes(2)
})
