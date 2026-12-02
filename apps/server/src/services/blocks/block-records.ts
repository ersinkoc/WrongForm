import { v } from '@oxog/vld'
import { blockFragmentSchema, checkBlockFragment, WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { blockMetadataSchema } from '../../api/schemas/blocks.js'
import { recordTag } from '../tenancy/record-revision.js'

type Fragment = v.infer<typeof blockFragmentSchema>
type Block = v.infer<typeof blockMetadataSchema>
const blockRow = blockMetadataSchema.extend({ createdAt: v.date(), archivedAt: v.date().nullable() })

export const blockColumns = 'id, name, description, current_version AS "currentVersion", created_at AS "createdAt", archived_at AS "archivedAt"'

export function readBlock(row: unknown): Block {
  const { createdAt, archivedAt, ...metadata } = blockRow.parse(row)
  return { ...metadata, createdAt: createdAt.toISOString(), archivedAt: archivedAt?.toISOString() ?? null }
}

export function blockTag(block: Block, version = block.currentVersion): string {
  return recordTag(['block', block.id, block.currentVersion, version, block.archivedAt])
}

export async function loadBlock(tx: SqlExecutor, tenantId: string, id: string, lock = false): Promise<Block> {
  const [row] = await tx.query(`SELECT ${blockColumns} FROM core.blocks WHERE tenant_id = $1 AND id = $2 ${lock ? 'FOR UPDATE' : ''}`, [tenantId, id])
  if (!row) throw new WfError('blocks.not_found', 'The block was not found')
  return readBlock(row)
}

export async function loadBlockFragment(tx: SqlExecutor, tenantId: string, id: string, version: number): Promise<Fragment> {
  const [row] = await tx.query('SELECT fragment FROM core.block_versions WHERE tenant_id = $1 AND block_id = $2 AND version = $3', [tenantId, id, version])
  if (!row) throw new WfError('blocks.version.not_found', 'The block version was not found')
  return blockFragmentSchema.parse(row.fragment)
}

export async function writeBlockVersion(tx: SqlExecutor, tenantId: string, id: string, version: number, fragment: Fragment): Promise<void> {
  const issues = checkBlockFragment(fragment)
  if (issues.length > 0) throw new WfError('validation.failed', 'The block fragment is invalid', {
    issues: issues.map(({ code, path }) => ({ code, path: ['fragment', ...path], message: 'Invalid block fragment' })),
  })
  await tx.query('INSERT INTO core.block_versions (tenant_id, block_id, version, fragment) VALUES ($1, $2, $3, $4::jsonb)',
    [tenantId, id, version, fragment])
}
