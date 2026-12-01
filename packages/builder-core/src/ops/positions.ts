import { nodeIdSchema } from '@wrongform/schema'
import type { FormSchema } from '@wrongform/schema'
import { nodePosition } from './apply.js'
import type { Op, ParentRef } from './types.js'

interface Location {
  readonly list: string
  readonly index: number
  readonly id: string
}

interface ListChanges {
  readonly remove?: Location
  readonly insert?: Location
}

function parentList(reference: ParentRef): string {
  return 'page' in reference ? reference.page : reference.node
}

export function listIds(schema: FormSchema, list: string): readonly string[] {
  if (list === 'pages') return schema.pages.map(page => page.id)
  if (list === 'variables') return schema.variables.map(variable => variable.name)
  const nodeId = nodeIdSchema.safeParse(list)
  if (!nodeId.success) return schema.pages.find(page => page.id === list)?.children ?? []
  const node = schema.nodes[nodeId.data]
  return node?.kind === 'section' || node?.kind === 'repeat' ? node.children : []
}

function removal(schema: FormSchema, op: Op): Location | undefined {
  switch (op.kind) {
    case 'node.delete':
    case 'node.move': {
      const source = nodePosition(schema, op.nodeId)
      return source && { list: parentList(source.parent), index: source.index, id: op.nodeId }
    }
    case 'page.delete':
    case 'page.move': {
      const index = schema.pages.findIndex(page => page.id === op.pageId)
      return index < 0 ? undefined : { list: 'pages', index, id: op.pageId }
    }
    case 'variable.delete': {
      const index = schema.variables.findIndex(variable => variable.name === op.name)
      return index < 0 ? undefined : { list: 'variables', index, id: op.name }
    }
    default: return undefined
  }
}

function placement(schema: FormSchema, op: Op): Location | undefined {
  switch (op.kind) {
    case 'node.insert': return { list: parentList(op.parent), index: op.index, id: op.node.id }
    case 'node.move': return { list: parentList(op.parent), index: op.index, id: op.nodeId }
    case 'page.insert': return { list: 'pages', index: op.index, id: op.page.id }
    case 'page.move': return { list: 'pages', index: op.index, id: op.pageId }
    case 'variable.upsert':
      return schema.variables.some(variable => variable.name === op.variable.name) ? undefined
        : { list: 'variables', index: op.index ?? schema.variables.length, id: op.variable.name }
    default: return undefined
  }
}

export function listChanges(schema: FormSchema, op: Op, inverse: readonly Op[], keepMove = false): ListChanges {
  if (!inverse.length && (!keepMove || (op.kind !== 'node.move' && op.kind !== 'page.move'))) return {}
  const remove = removal(schema, op)
  const insert = placement(schema, op)
  return { ...(remove && { remove }), ...(insert && { insert }) }
}

// Every entry is the authoritative index for one insertion gap in the original list.
export class Positions {
  constructor(private readonly gaps = new Map<string, readonly number[]>()) {}

  fork(): Positions { return new Positions(new Map(this.gaps)) }

  private read(schema: FormSchema, list: string): readonly number[] {
    return this.gaps.get(list) ?? Array.from({ length: listIds(schema, list).length + 1 }, (_, index) => index)
  }

  project(op: Op, left: FormSchema, right: FormSchema): Op {
    if (op.kind === 'variable.upsert') {
      if (op.index === undefined) return op
      if (right.variables.some(variable => variable.name === op.variable.name)) return { kind: 'variable.upsert', variable: op.variable }
    }
    const entered = placement(left, op) ?? (op.kind === 'variable.upsert' && op.index !== undefined
      ? { list: 'variables', index: op.index, id: op.variable.name } : undefined)
    if (!entered || !('index' in op)) return op
    let gaps = this.read(left, entered.list)
    const localSource = removal(left, op)
    if (localSource?.list === entered.list) gaps = gaps.toSpliced(localSource.index, 1)
    const remoteSource = removal(right, op)
    if (remoteSource?.list === entered.list) gaps = this.removeRight(gaps, remoteSource.index)
    return { ...op, index: gaps[entered.index] ?? entered.index }
  }

  advance(left: FormSchema, right: FormSchema, local: ListChanges, remote: ListChanges, align = true): void {
    if (local.remove) {
      const { list, index } = local.remove
      this.gaps.set(list, this.read(left, list).toSpliced(index, 1))
    }
    if (remote.remove) {
      const { list, index } = remote.remove
      this.gaps.set(list, this.removeRight(this.read(left, list), index))
    }
    if (remote.insert) {
      const { list, index } = remote.insert
      this.gaps.set(list, this.read(left, list).map(gap => gap >= index ? gap + 1 : gap))
    }
    if (local.insert) {
      const { list, index, id } = local.insert
      const gaps = this.read(left, list)
      const position = align ? listIds(right, list).indexOf(id) : -1
      this.gaps.set(list, position < 0 ? gaps.toSpliced(index, 0, gaps[index] ?? 0) : [
        ...gaps.slice(0, index).map(gap => Math.min(gap, position)), position, position + 1,
        ...gaps.slice(index + 1).map(gap => Math.max(gap, position + 1)),
      ])
    } else if (align && remote.insert) {
      const { list, index, id } = remote.insert
      const known = listIds(left, list).indexOf(id)
      if (known >= 0) {
        const gaps = this.read(left, list)
        this.gaps.set(list, [
          ...gaps.slice(0, known).map(gap => Math.min(gap, index)), index, index + 1,
          ...gaps.slice(known + 2).map(gap => Math.max(gap, index + 1)),
        ])
      }
    }
  }

  private removeRight(gaps: readonly number[], index: number): readonly number[] {
    return gaps.map(gap => gap > index ? gap - 1 : gap)
  }
}
