import { expect, test } from 'vitest'
import { orderCells } from './graph.js'

test('orders dependencies first and returns their direct consumers', () => {
  const graph = orderCells(new Map([
    ['total', ['subtotal', 'tax', 'subtotal']],
    ['tax', ['subtotal']], ['subtotal', ['raw']], ['isolated', []], ['raw', []],
  ]))
  expect(graph.order).toEqual(['raw', 'subtotal', 'tax', 'total', 'isolated'])
  expect(graph.dependents.get('subtotal')).toEqual(['total', 'tax'])
  expect(graph.dependents.get('isolated')).toEqual([])
  expect(graph.cycles).toEqual([])
})

test('reports closed self and indirect cycles in traversal order', () => {
  const graph = orderCells(new Map([
    ['a', ['b']], ['b', ['c']], ['c', ['a']], ['single', ['single']], ['clean', []],
  ]))
  expect(graph.cycles).toEqual([['a', 'b', 'c', 'a'], ['single', 'single']])
})

test('orders long chains iteratively and accepts references to input cells', () => {
  const count = 12_000
  const dependencies = new Map(Array.from({ length: count }, (_, i) => [String(i), [String(i + 1)]]))
  const graph = orderCells(dependencies)
  expect(graph.order).toHaveLength(count + 1)
  expect(graph.order[0]).toBe(String(count))
  expect(graph.order.at(-1)).toBe('0')
  expect(graph.dependents.get(String(count))).toEqual([String(count - 1)])
})
