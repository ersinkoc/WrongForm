import { expect, test } from 'vitest'
import { cropWindow, fitImageDimensions } from './image-processing.js'

const original = { width: 1200, height: 800 }

test('fits the longest edge without upscaling or producing empty images', () => {
  expect(fitImageDimensions(original, 600)).toEqual({ width: 600, height: 400 })
  expect(fitImageDimensions({ width: 3, height: 3600 }, 250)).toEqual({ width: 1, height: 250 })
  expect(fitImageDimensions(original, 1600)).toEqual(original)
})

test('centers a fixed crop and lets users position the zoomed rectangle within the original', () => {
  expect(cropWindow(original, { aspect: 1, zoom: 1, horizontal: 50, vertical: 50 })).toEqual({ x: 200, y: 0, width: 800, height: 800 })
  expect(cropWindow(original, { aspect: 1, zoom: 2, horizontal: 100, vertical: 100 })).toEqual({ x: 800, y: 400, width: 400, height: 400 })
  expect(cropWindow(original, { aspect: 1.5, zoom: 1, horizontal: 0, vertical: 0 })).toEqual({ ...original, x: 0, y: 0 })
  expect(cropWindow({ width: 1, height: 1 }, { aspect: 0.1, zoom: 3, horizontal: 100, vertical: 100 }))
    .toEqual({ x: 0, y: 0, width: 1, height: 1 })
})
