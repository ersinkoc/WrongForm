import { expect, test } from 'vitest'
import { changeWidth, equalWidths } from './widths.js'

test('keeps every layout width positive and total after adding or resizing columns', () => {
  for (const count of [1, 2, 3, 12]) {
    const widths = equalWidths(count)
    expect(widths).toHaveLength(count)
    expect(widths.reduce((sum, width) => sum + width, 0)).toBeCloseTo(100, 8)
    expect(widths.every(width => width > 0)).toBe(true)
  }
  expect(changeWidth([20, 30, 50], 2, 60)).toEqual([16, 24, 60])
  expect(changeWidth([50, 50], 0, 100)).toEqual([50, 50])
})
