import { isBuiltin } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, relative, resolve, sep } from 'node:path'
import { definePlugin, defineRule } from '@oxog/codeguardian'
import type { Finding, RuleContext } from '@oxog/codeguardian'
import ts from 'typescript'

const PURE_PACKAGES = new Set(['kernel', 'schema', 'engine', 'plugin-sdk', 'workflow-engine'])
const CORE_IMPORTS: Readonly<Record<string, readonly string[]>> = {
  schema: ['@oxog/vld', '@oxog/types'],
  engine: ['@wrongform/schema', '@oxog/*'],
  'workflow-engine': ['@wrongform/schema', '@oxog/vld'],
  kernel: ['@wrongform/schema', '@oxog/*'],
  'plugin-sdk': ['@wrongform/schema', '@wrongform/engine', '@oxog/vld'],
  'builder-core': ['@wrongform/schema', '@wrongform/engine', '@wrongform/sdk', '@oxog/*'],
  renderer: ['@wrongform/schema', '@wrongform/engine', '@wrongform/ui', '@wrongform/plugin-sdk', 'react'],
  'builder-react': ['@wrongform/builder-core', '@wrongform/renderer', '@wrongform/ui', '@wrongform/plugin-sdk', 'react', '@radix-ui/*', '@oxog/dragkit', '@oxog/codeshine'],
}
const ADMIN_RUNTIME_IMPORTS = [
  '@wrongform/builder-react', '@wrongform/renderer', '@wrongform/ui', '@wrongform/sdk', '@wrongform/plugin-sdk',
]

export interface Manifest {
  dependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
  devDependencies?: Record<string, string>
}

export function readManifest(path: string): Manifest {
  // Workspace package manifests are parsed by pnpm before this verifier runs.
  return JSON.parse(readFileSync(path, 'utf8')) as Manifest
}

function packageName(specifier: string): string {
  const parts = specifier.split('/')
  return parts.slice(0, specifier.startsWith('@') ? 2 : 1).join('/')
}

function allows(patterns: readonly string[], name: string): boolean {
  return patterns.some(pattern => pattern.endsWith('*') ? name.startsWith(pattern.slice(0, -1)) : pattern === name)
}

function workspaceDirectory(file: string): string | undefined {
  const [group, name, example] = file.split('/')
  if (!name || !group || !['apps', 'packages', 'plugins', 'integrations', 'tooling'].includes(group)) return
  return group === 'plugins' && name === 'examples' && example ? `${group}/${name}/${example}` : `${group}/${name}`
}

function finding(context: RuleContext, node: ts.Node, message: string): Finding {
  const position = context.ast.getLineAndCharacterOfPosition(node.getStart(context.ast))
  return { file: context.file.path, line: position.line + 1, column: position.character + 1, message }
}

function moduleReference(node: ts.Node): ts.StringLiteralLike | undefined {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
    return node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier) ? node.moduleSpecifier : undefined
  }
  if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteralLike(node.argument.literal)) {
    return node.argument.literal
  }
  if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
    const specifier = node.arguments[0]
    return specifier && ts.isStringLiteralLike(specifier) ? specifier : undefined
  }
}

function importViolation(root: string, file: string, specifier: string, typeOnly: boolean, dynamic: boolean): string | undefined {
  const workspace = workspaceDirectory(file)
  if (!workspace) return
  const [group, name] = workspace.split('/')
  if (!name) return

  if (specifier.startsWith('.')) {
    const target = relative(root, resolve(root, dirname(file), specifier)).split(sep).join('/')
    if (!target.startsWith(`${workspace}/`)) return 'Cross-package relative import. Use the package public API.'
    return
  }

  const dependency = packageName(specifier)
  if (dependency.startsWith('@wrongform/') && /^\/(?:src|dist)(?:\/|$)/.test(specifier.slice(dependency.length))) {
    return 'WrongForm internal module. Use the package public API.'
  }
  if (isBuiltin(specifier) && group === 'packages' && PURE_PACKAGES.has(name)) {
    return name === 'kernel' ? undefined : 'Node built-ins are restricted to the kernel among pure packages.'
  }

  const test = /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file)
  if (test && ['vitest', 'fast-check', '@vitest/browser', '@vitest/browser-playwright'].includes(dependency)) return
  if (file.endsWith('.browser.test.tsx')) {
    if (dependency === 'react-dom' && ['packages/renderer', 'packages/builder-react'].includes(workspace)) return
    if (dependency === 'axe-core' && workspace === 'packages/renderer') return
  }
  if (dependency === 'axe-core' && file === 'packages/postgres/src/runtime-quality.integration.test.ts') return
  const engineE2E = file.startsWith('packages/engine/test/') && file.endsWith('.e2e.ts')
  if (engineE2E && ['@playwright/test', 'fast-check', 'vite'].includes(dependency)) return

  if (group === 'packages' && Object.hasOwn(CORE_IMPORTS, name)) {
    if (name === 'kernel' && specifier === '@wrongform/plugin-sdk' && typeOnly) return
    const permitted = CORE_IMPORTS[name] ?? []
    if (!allows(permitted, dependency)) return `Dependency ${dependency} is outside the ${name} import boundary.`
  }
  if (group === 'plugins') {
    const manifest = readManifest(resolve(root, workspace, 'package.json'))
    if (test && dependency === '@wrongform/testing' && manifest.devDependencies?.[dependency]) return
    if (file.endsWith('.browser.test.tsx') && dependency === 'react-dom' && manifest.devDependencies?.[dependency]) return
    const declared = { ...manifest.dependencies, ...manifest.optionalDependencies, ...manifest.peerDependencies }
    const shared = allows(['@wrongform/plugin-sdk', '@wrongform/ui', '@oxog/*'], dependency)
    if (!shared && (dependency.startsWith('@wrongform/') || !Object.hasOwn(declared, dependency))) {
      return 'Plugins may use the public SDK, UI, @oxog packages and their declared external dependencies.'
    }
  }
  if (group === 'apps' && dependency.startsWith('@wrongform/')) {
    if (name === 'server' && specifier === '@wrongform/renderer/print') return
    if ((specifier === '@wrongform/plugin-sheets-google/oauth' || specifier === '@wrongform/plugin-sheets-google') && file === 'apps/server/src/services/integrations/google-sheets.ts') return
    if (specifier === '@wrongform/script-sandbox' && file.startsWith('apps/server/src/services/scripts/')) return
    if (specifier === '@wrongform/script-sandbox' && dynamic &&
      ['apps/runtime/src/published-form.tsx', 'apps/admin/src/pages/forms/admin-preview-scripts.ts'].includes(file)) return
    if (name === 'server' && !allows(['@wrongform/kernel', '@wrongform/builder-core', '@wrongform/engine', '@wrongform/workflow-engine'], dependency)) {
      return 'The server uses public kernel, builder-core, engine, workflow-engine and renderer print APIs. Script services use the isolated public sandbox. Plugins load dynamically.'
    }
    if (name === 'runtime' && specifier === '@wrongform/embed' && typeOnly) return
    if ((name === 'admin' || name === 'runtime') && !allows(ADMIN_RUNTIME_IMPORTS, dependency)) {
      return `Dependency ${dependency} is outside the ${name} import boundary.`
    }
  }
}

export function architecturePlugin(root: string) {
  return definePlugin({
    name: 'wrongform',
    version: '1.0.0',
    install(kernel) {
      kernel.registerRule(defineRule({
        name: 'wrongform/import-boundaries',
        category: 'architecture',
        severity: 'error',
        description: 'Enforce workspace import directions and public entry points',
        check(context) {
          const findings: Finding[] = []
          function visit(node: ts.Node) {
            const reference = moduleReference(node)
            const typeOnly = ts.isImportDeclaration(node) && node.importClause?.isTypeOnly === true
            const dynamic = ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword
            const error = reference && importViolation(root, context.file.path, reference.text, typeOnly, dynamic)
            if (reference && error) findings.push(finding(context, reference, error))
            ts.forEachChild(node, visit)
          }
          visit(context.ast)
          return findings
        },
      }))
      kernel.registerRule(defineRule({
        name: 'wrongform/no-console-log',
        category: 'quality',
        severity: 'error',
        description: 'Use the structured logger instead of console.log',
        check(context) {
          const findings: Finding[] = []
          context.walk(context.ast, {
            CallExpression(node) {
              if (ts.isCallExpression(node) && context.isConsoleCall(node, 'log')) {
                findings.push(finding(context, node, 'Use the structured logger.'))
              }
            },
          })
          return findings
        },
      }))
    },
  })
}

export function purePackageViolations(name: string, manifest: Manifest): string[] {
  if (!PURE_PACKAGES.has(name)) return []
  const runtime = { ...manifest.dependencies, ...manifest.optionalDependencies, ...manifest.peerDependencies }
  return Object.keys(runtime).filter(dependency => !allows(CORE_IMPORTS[name] ?? [], dependency))
}
