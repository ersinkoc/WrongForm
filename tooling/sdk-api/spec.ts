import ts from 'typescript'

const contexts = [
  ['server', 'ServerContext'],
  ['runtime', 'RuntimeContext'],
  ['builder', 'BuilderContext'],
  ['print', 'PrintContext'],
] as const

function markedSection(markdown: string, name: string) {
  const start = `<!-- ${name}:start -->`
  const end = `<!-- ${name}:end -->`
  const [before, content, ...extraStarts] = markdown.split(start)
  const parts = content?.split(end)
  if (before === undefined || extraStarts.length || parts?.length !== 2 || parts[0] === undefined || parts[1] === undefined) {
    throw new Error(`Expected one ${name} marker pair`)
  }
  return { before: before + start, contents: parts[0], after: end + parts[1] }
}

export function updateSdkSpec(root: string, client: string, markdown: string): string {
  const program = ts.createProgram([root, client], {
    target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.NodeNext, strict: true, types: [],
  })
  const checker = program.getTypeChecker()

  function publicType(path: string, name: string) {
    const source = program.getSourceFile(path)
    const module = source && checker.getSymbolAtLocation(source)
    const exported = module && checker.getExportsOfModule(module).find(symbol => symbol.name === name)
    if (!source || !exported) throw new Error(`Missing exported SDK type ${name} in ${path}`)
    const symbol = exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported
    return { source, type: checker.getDeclaredTypeOfSymbol(symbol) }
  }

  const hookNames = publicType(root, 'HookMap').type.getProperties().map(hook => hook.name)
  const hooks = markedSection(markdown, 'sdk-hooks')
  const documented = new Set<string>()
  for (const match of hooks.contents.matchAll(/^\| `([^`]+)` \|/gmu)) {
    const name = match[1]
    if (!name) continue
    if (documented.has(name)) throw new Error(`Duplicate documented hook: ${name}`)
    documented.add(name)
  }
  const missing = hookNames.filter(name => !documented.has(name))
  const unknown = [...documented].filter(name => !hookNames.includes(name))
  if (missing.length || unknown.length) {
    throw new Error(`SDK hook catalog drift (missing: ${missing.join(', ') || 'none'}; unknown: ${unknown.join(', ') || 'none'})`)
  }

  const contribution = publicType(root, 'PluginContribution').type
  const names = (contribution.isUnion() ? contribution.types : [contribution]).map(type => {
    if (!type.isStringLiteral()) throw new Error('SDK contributions must be string literals')
    return type.value
  })
  const entries = contexts.map(([entry, type]) => publicType(entry === 'server' ? root : client, type))
  const rows = names.map(name => {
    const property = name === 'httpRoutes' ? 'http' : name
    const registration = entries.map(({ source, type }) => {
      const registry = type.getProperty(property)
      if (!registry) return '—'
      const members = checker.getTypeOfSymbolAtLocation(registry, source).getProperties()
      const methods = members.filter(member => /^(register|define|route)/u.test(member.name)
        && checker.getTypeOfSymbolAtLocation(member, source).getCallSignatures().length > 0)
        .map(member => member.name).sort()
      return methods.map(method => `\`${name === property ? '' : `${property}.`}${method}\``).join(', ') || '—'
    })
    if (registration.every(entry => entry === '—')) throw new Error(`Missing SDK registration methods for ${name}`)
    return `| \`${name}\` | ${registration.join(' | ')} |`
  })
  const table = ['| Katkı | Server | Runtime | Builder | Print |', '| --- | --- | --- | --- | --- |', ...rows].join('\n')
  const section = markedSection(markdown, 'sdk-registries')
  return `${section.before}\n${table}\n${section.after}`
}
