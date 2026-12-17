import { parseWfxReference } from '../src/wfx-reference-data.js'
import type { WfxReferenceData } from '../src/wfx-reference-data.js'

function inlineCode(text: string) {
  return [...text.matchAll(/`([^`]+)`/gu)].flatMap(match => match[1] ?? [])
}

function section(spec: string, number: number) {
  const heading = `\n## ${number}. `
  const start = spec.indexOf(heading)
  if (start < 0) throw new Error(`Missing WFX specification section ${number}`)
  const body = spec.slice(spec.indexOf('\n', start + heading.length) + 1)
  return body.split('\n## ')[0] ?? ''
}

function table(spec: string, number: number, columns: number) {
  const [, separator, ...rows] = section(spec, number).split('\n').filter(line => line.startsWith('|'))
  if (!separator || !rows.length) throw new Error(`Missing WFX table in section ${number}`)
  return rows.map(line => {
    const cells = line.slice(1, -1).split(/(?<!\\)\|/u).map(cell => cell.trim().replace(/\\+\|/gu, '|').replaceAll('**', ''))
    if (!line.endsWith('|') || cells.length !== columns) throw new Error(`Invalid WFX table row in section ${number}: ${line}`)
    return cells
  })
}

export function extractWfxReference(input: string): WfxReferenceData {
  const spec = input.replaceAll('\r\n', '\n')
  const grammar = /^```\w*\n([\s\S]+?)\n```$/mu.exec(section(spec, 2))?.[1]
  const operators = [...section(spec, 5).matchAll(/^(\d+)\. (.+)$/gmu)].map(([, precedence, line]) => ({
    precedence: Number(precedence), tokens: inlineCode(line ?? ''),
  }))
  if (operators.some(({ precedence }, index) => precedence !== index + 1)) throw new Error('Invalid WFX operator precedence order')

  const seen = new Set<string>()
  const functions = table(spec, 6, 3).flatMap(([group, declaration, description]) => {
    const names = inlineCode(group ?? '')
    const [signature] = inlineCode(declaration ?? '')
    if (!names.length || !signature || description === undefined) throw new Error(`Invalid WFX function row: ${group}`)
    return names.map(name => {
      if (seen.has(name)) throw new Error(`Duplicate WFX function ${name}`)
      seen.add(name)
      return { name, signature, description }
    })
  })
  return parseWfxReference({ grammar, operators, functions, context: table(spec, 3, 2), types: table(spec, 4, 3), limits: table(spec, 8, 3) })
}

export function assertWfxCoverage(reference: WfxReferenceData, registered: readonly string[]) {
  const documented = new Set(reference.functions.map(({ name }) => name))
  const shipped = new Set(registered)
  const missing = registered.filter(name => !documented.has(name))
  const extra = [...documented].filter(name => !shipped.has(name))
  if (missing.length || extra.length) {
    throw new Error(`WFX catalog differs from SDK (undocumented: ${missing.join(', ') || 'none'}; unavailable: ${extra.join(', ') || 'none'})`)
  }
}
