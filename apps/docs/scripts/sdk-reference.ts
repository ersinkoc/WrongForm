import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { v } from '@oxog/vld'
import ts from 'typescript'

const manifestSchema = v.object({
  name: v.string().min(1), version: v.string().min(1),
  exports: v.record(v.string(), v.object({ types: v.string().min(1) })),
})

function readDeclaration(node: ts.Declaration) {
  const text = node.getText()
  if (ts.isInterfaceDeclaration(node)) return { kind: 'interface', text } as const
  if (ts.isTypeAliasDeclaration(node)) return { kind: 'type', text } as const
  if (ts.isClassDeclaration(node)) return { kind: 'class', text } as const
  if (ts.isFunctionDeclaration(node)) return { kind: 'function', text } as const
  if (ts.isEnumDeclaration(node)) return { kind: 'enum', text } as const
  if (ts.isModuleDeclaration(node)) return { kind: 'namespace', text } as const
  if (ts.isVariableDeclaration(node) && ts.isVariableDeclarationList(node.parent)) {
    const binding = node.parent.flags & ts.NodeFlags.Const ? 'const' : node.parent.flags & ts.NodeFlags.Let ? 'let' : 'var'
    return { kind: 'variable', text: `declare ${binding} ${text};` } as const
  }
  throw new Error(`Unsupported SDK declaration: ${ts.SyntaxKind[node.kind]}`)
}

interface ExportGroup {
  readonly imports: string[]
  readonly symbol: ts.Symbol
}

export async function buildSdkReference(directory: URL) {
  const manifest = manifestSchema.parse(JSON.parse(await readFile(new URL('package.json', directory), 'utf8')))
  const entries = ['.', './client'].map(key => {
    const entry = manifest.exports[key]
    if (!entry) throw new Error(`Missing SDK export ${key}`)
    return {
      name: key === '.' ? manifest.name : `${manifest.name}/client`,
      path: fileURLToPath(new URL(entry.types, directory)),
    }
  })
  const program = ts.createProgram(entries.map(entry => entry.path), {
    target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.NodeNext, strict: true, types: [],
  })
  const checker = program.getTypeChecker()
  const exports = new Map<string, Map<ts.Symbol, ExportGroup>>()
  for (const entry of entries) {
    const file = program.getSourceFile(entry.path)
    const module = file && checker.getSymbolAtLocation(file)
    if (!module) throw new Error(`Missing SDK declarations for ${entry.name}`)
    for (const named of checker.getExportsOfModule(module)) {
      const symbol = named.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(named) : named
      const groups = exports.get(named.name) ?? new Map<ts.Symbol, ExportGroup>()
      const group = groups.get(symbol) ?? { symbol, imports: [] }
      group.imports.push(entry.name)
      groups.set(symbol, group)
      exports.set(named.name, groups)
    }
  }
  if (!exports.size) throw new Error('SDK entry points do not export any declarations')
  const catalog = [...exports].sort(([first], [second]) => first.localeCompare(second, 'en')).flatMap(([name, groups]) => {
    return [...groups.values()].map(({ symbol, imports }) => {
      const declarations = symbol.declarations?.map(readDeclaration) ?? []
      const first = declarations[0]
      if (!first) throw new Error(`Missing declaration for SDK export ${name}`)
      const id = groups.size === 1 ? name : `${name}-${imports[0] === manifest.name ? 'root' : 'client'}`
      return {
        id, name, declaredName: symbol.name, imports, kind: first.kind,
        description: ts.displayPartsToString(symbol.getDocumentationComment(checker)),
        deprecated: symbol.getJsDocTags(checker).some(tag => tag.name === 'deprecated'),
        declaration: declarations.map(part => part.text).join('\n\n'),
      }
    })
  })
  return { name: manifest.name, version: manifest.version, entries: catalog }
}
