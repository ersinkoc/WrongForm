import { fileURLToPath } from 'node:url'
import { normalizePath, parseSync, Visitor, type ESTree, type Plugin } from 'vite'

const packagesDirectory = normalizePath(fileURLToPath(new URL('../../../../packages/', import.meta.url)))
const schemaModule = /^(?:engine|schema|sdk-js|workflow-engine)\/dist\/.+\.js$/u
const schemaConstructors = new Set([
  'strictObject', 'object', 'string', 'number', 'enum', 'literal', 'boolean', 'record', 'array',
  'discriminatedUnion', 'union', 'unknown', 'strict', 'tuple', 'null', 'lazy', 'json', 'email', 'date',
])
const schemaMethods = new Set([
  'int', 'positive', 'nonnegative', 'nonempty', 'min', 'max', 'length', 'regex', 'nullable', 'exactOptional',
  'optional', 'default', 'pipe', 'email', 'refine', 'describe', 'extend', 'pick', 'omit', 'strict', 'safe', 'finite',
  'trim', 'toLowerCase', 'base64',
])

interface SchemaNames {
  /** Local names of the vld import. */
  readonly imports: ReadonlySet<string>
  /** Top-level bindings of this module that start as a schema. The compiler emits constants as `var`. */
  readonly schemas: ReadonlySet<string>
}

function callsSchemaConstructor(expression: ESTree.Expression, names: SchemaNames): boolean {
  if (expression.type !== 'CallExpression' || expression.optional) return false
  const { callee } = expression
  if (callee.type !== 'MemberExpression' || callee.computed || callee.optional || callee.property.type !== 'Identifier') return false
  const { imports, schemas } = names
  const { object, property } = callee
  if (object.type === 'Identifier') {
    return imports.has(object.name) ? schemaConstructors.has(property.name) : schemas.has(object.name) && schemaMethods.has(property.name)
  }
  if (object.type === 'MemberExpression' && !object.computed && !object.optional &&
    object.object.type === 'Identifier' && imports.has(object.object.name) &&
    object.property.type === 'Identifier' && object.property.name === 'iso') {
    return property.name === 'date' || property.name === 'datetime'
  }
  return schemaMethods.has(property.name) && callsSchemaConstructor(object, names)
}

export function annotateSchemaInitializers(code: string, id: string): string | undefined {
  if (!id.startsWith(packagesDirectory) || !schemaModule.test(id.slice(packagesDirectory.length))) return
  const { program, errors } = parseSync(id, code)
  if (errors.length > 0) return

  const imports = new Set<string>()
  const declarations: ESTree.VariableDeclaration[] = []
  for (const statement of program.body) {
    if (statement.type === 'ImportDeclaration' && statement.source.value === '@oxog/vld') {
      for (const specifier of statement.specifiers) {
        if (specifier.type === 'ImportSpecifier' && specifier.imported.type === 'Identifier' && specifier.imported.name === 'v') {
          imports.add(specifier.local.name)
        }
      }
    }
    const declaration = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement
    if (declaration?.type === 'VariableDeclaration') declarations.push(declaration)
  }
  if (imports.size === 0) return

  const schemas = new Set<string>()
  const names = { imports, schemas }
  for (const declaration of declarations) {
    for (const { id: name, init } of declaration.declarations) {
      if (name.type === 'Identifier' && init && callsSchemaConstructor(init, names)) schemas.add(name.name)
    }
  }

  const offsets = new Set<number>()
  const otherCalls = new Set<number>()
  let nestedScope = 0
  const enterScope = () => { nestedScope++ }
  const exitScope = () => { nestedScope-- }
  new Visitor({
    ArrowFunctionExpression: enterScope, 'ArrowFunctionExpression:exit': exitScope,
    FunctionExpression: enterScope, 'FunctionExpression:exit': exitScope,
    ClassExpression: enterScope, 'ClassExpression:exit': exitScope,
    CallExpression(call) {
      if (nestedScope !== 0) return
      if (callsSchemaConstructor(call, names)) offsets.add(call.start)
      else otherCalls.add(call.start)
    },
  }).visit({ ...program, body: declarations })
  // An outer call can start at the same offset as its schema receiver.
  for (const offset of otherCalls) offsets.delete(offset)
  if (offsets.size === 0) return

  const pieces: string[] = []
  let previous = 0
  for (const offset of [...offsets].sort((a, b) => a - b)) {
    pieces.push(code.slice(previous, offset), '/* @__PURE__ */ ')
    previous = offset
  }
  return pieces.join('') + code.slice(previous)
}

export const pureSchemaInitializers: Plugin = {
  name: 'wrongform-pure-schema-initializers',
  apply: 'build',
  enforce: 'pre',
  transform(code, id) { return annotateSchemaInitializers(code, id) },
}
