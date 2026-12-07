import { Err, Ok, toRetryMessage, v } from '@oxog/vld'
import type { Result } from '@oxog/vld'
import { nodeIdSchema, pageIdSchema } from '@wrongform/schema'
import type { NodeId, PageId } from '@wrongform/schema'
import { opSchema } from '../ops/schemas.js'
import type { Op } from '../ops/types.js'
import { aiProposalShape, proposedPageRules, temporaryId } from './tool-schema.js'
import type { ProposedNode, ProposedOp, ProposedPage } from './tool-schema.js'

export interface ProposalIds {
  readonly node: () => NodeId
  readonly page: () => PageId
  readonly existingPage?: (page: PageId) => PageId
}

export interface AiProposal {
  readonly summary: string
  readonly ops: readonly Op[]
}

interface ProposalIssue {
  readonly stage: 'schema' | 'identifiers'
  readonly message: string
}

class InvalidProposal extends Error {
  constructor(readonly stage: ProposalIssue['stage'], message: string) { super(message) }
}

const canonicalOps = v.array(opSchema)

function resolveTemporaryIds(ops: readonly ProposedOp[], ids: ProposalIds): unknown[] {
  const claimed = new Set<string>()
  const nodes = new Map<string, NodeId>()
  const pages = new Map<string, PageId>()

  function claim(label: string) {
    if (claimed.has(label)) throw new InvalidProposal('identifiers', `Declare ${label} only once.`)
    claimed.add(label)
  }
  function declareNodes(added: readonly ProposedNode[]) {
    for (const { id } of added) {
      claim(id)
      nodes.set(id, ids.node())
    }
  }
  for (const op of ops) {
    if (op.kind === 'node.insert') declareNodes([op.node, ...op.descendants])
    if (op.kind === 'page.insert') {
      claim(op.page.id)
      pages.set(op.page.id, ids.page())
      declareNodes(op.nodes ?? [])
    }
  }

  function nodeId(id: string): NodeId {
    if (!temporaryId.safeParse(id).success) return nodeIdSchema.parse(id)
    const actual = nodes.get(id)
    if (!actual) throw new InvalidProposal('identifiers', `Declare ${id} as a new node before referencing it.`)
    return actual
  }
  function pageId(id: string): PageId {
    if (!temporaryId.safeParse(id).success) {
      const existing = pageIdSchema.parse(id)
      return ids.existingPage?.(existing) ?? existing
    }
    const actual = pages.get(id)
    if (!actual) throw new InvalidProposal('identifiers', `Declare ${id} as a new page before referencing it.`)
    return actual
  }
  function parent(reference: { node: string } | { page: string }) {
    return 'node' in reference ? { node: nodeId(reference.node) } : { page: pageId(reference.page) }
  }
  function node(value: ProposedNode) {
    const id = nodeId(value.id)
    return 'children' in value ? { ...value, id, children: value.children.map(nodeId) } : { ...value, id }
  }
  function next(rules: v.infer<typeof proposedPageRules>) {
    return rules.map(rule => ({ ...rule, goto: rule.goto === '$submit' ? rule.goto : pageId(rule.goto) }))
  }
  function page({ id, children, next: rules, ...value }: ProposedPage) {
    return { ...value, id: pageId(id), children: children.map(nodeId), ...(rules && { next: next(rules) }) }
  }

  return ops.map(op => {
    switch (op.kind) {
      case 'node.insert':
        return { ...op, parent: parent(op.parent), node: node(op.node), descendants: op.descendants.map(node) }
      case 'node.move':
        return { ...op, nodeId: nodeId(op.nodeId), parent: parent(op.parent) }
      case 'node.delete': case 'node.set': case 'node.unset': case 'node.changeType':
        return { ...op, nodeId: nodeId(op.nodeId) }
      case 'page.insert': {
        const { nodes: additions, ...insert } = op
        return { ...insert, page: page(op.page), ...(additions && { nodes: additions.map(node) }) }
      }
      case 'page.delete': case 'page.move': case 'page.unset':
        return { ...op, pageId: pageId(op.pageId) }
      case 'page.set': {
        const id = pageId(op.pageId)
        if (op.path[0] !== 'next') return { ...op, pageId: id }
        const rules = proposedPageRules.safeParse(op.value)
        if (!rules.success) throw new InvalidProposal('schema', toRetryMessage(rules, { input: op.value }))
        return { ...op, pageId: id, value: next(rules.data) }
      }
      default:
        return op
    }
  })
}

export function parseAiProposal(input: unknown, ids: ProposalIds): Result<AiProposal, ProposalIssue> {
  const proposal = aiProposalShape.safeParse(input)
  if (!proposal.success) return Err({ stage: 'schema', message: toRetryMessage(proposal, { input }) })
  try {
    const resolved = resolveTemporaryIds(proposal.data.ops, ids)
    const result = canonicalOps.safeParse(resolved)
    return result.success
      ? Ok({ summary: proposal.data.summary, ops: result.data })
      : Err({ stage: 'schema', message: toRetryMessage(result, { input: resolved }) })
  } catch (failure) {
    if (failure instanceof InvalidProposal) return Err({ stage: failure.stage, message: failure.message })
    throw failure
  }
}
