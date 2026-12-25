import { expect, test } from 'vitest'
import { project, shift, unproject, visibleTiles } from './web-mercator.js'

test('converts between coordinates and map pixels', () => {
  expect(project({ latitude: 0, longitude: 0 }, 1)).toEqual({ x: 256, y: 256 })
  const back = unproject(project({ latitude: 41.0082, longitude: 28.9784 }, 15), 15)
  expect(back.latitude).toBeCloseTo(41.0082, 8)
  expect(back.longitude).toBeCloseTo(28.9784, 8)
  expect(shift({ latitude: 0, longitude: 179.9 }, 2, 10, 0).longitude).toBeLessThan(-170)
  expect(shift({ latitude: 85, longitude: 0 }, 1, 0, -900).latitude).toBeLessThan(85.06)
})

test('lists the visible tiles across the date line and never above or below the world', () => {
  const tiles = visibleTiles({ latitude: 0, longitude: 180 }, 2, 300, 200)
  expect(tiles.map(({ x, y }) => `${x}/${y}`)).toEqual(['3/1', '0/1', '3/2', '0/2'])
  expect(visibleTiles({ latitude: 0, longitude: 0 }, 0, 256, 1_000).every(tile => tile.y === 0)).toBe(true)
})
