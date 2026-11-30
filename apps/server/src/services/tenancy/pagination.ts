import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { HttpParameter } from '../../http/route.js'

export const paging: readonly HttpParameter[] = [
  { in: 'query', name: 'limit', required: false, schema: v.string().regex(/^(?:[1-9][0-9]?|1[0-9]{2}|200)$/u) },
  { in: 'query', name: 'cursor', required: false, schema: v.string().max(160).regex(/^[A-Za-z0-9_-]+$/u) },
]

export function pagination(request: Request, collection: string, schema: v.Schema<string, unknown, unknown>) {
  const { searchParams } = new URL(request.url)
  const limit = Number(searchParams.get('limit') ?? 50)
  const cursor = searchParams.get('cursor')
  if (cursor === null) return { limit, after: null }
  const decoded = Buffer.from(cursor, 'base64url')
  const [kind, id, extra] = decoded.toString('utf8').split(':')
  if (decoded.toString('base64url') !== cursor || kind !== collection || extra !== undefined || !schema.safeParse(id).success) {
    throw new WfError('validation.cursor', 'Invalid pagination cursor')
  }
  return { limit, after: id ?? null }
}

export function page<Item extends { id: string }>(collection: string, rows: readonly Item[], limit: number, cursorKey: (item: Item) => string = item => item.id) {
  const items = rows.slice(0, limit)
  const last = items.at(-1)
  return { items, nextCursor: rows.length > limit && last ? Buffer.from(`${collection}:${cursorKey(last)}`).toString('base64url') : null }
}
