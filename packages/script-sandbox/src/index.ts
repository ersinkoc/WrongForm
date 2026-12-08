import { v } from '@oxog/vld'
import { getQuickJS, Scope } from 'quickjs-emscripten'
import type { QuickJSContext, QuickJSHandle } from 'quickjs-emscripten'
import { guestBootstrap } from './guest-bootstrap.js'

const maxSourceBytes = 32 * 1_024
const maxJsonBytes = 64 * 1_024
const memoryLimit = 16 * 1_024 * 1_024
const timeLimitMs = 50
const utf8 = new TextEncoder()
const sourceSchema = v.string().min(1).max(maxSourceBytes).refine(source => utf8.encode(source).length <= maxSourceBytes)
const request = v.strictObject({
  source: sourceSchema,
  inputJson: v.string().min(1).max(maxJsonBytes),
  locale: v.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,62}$/u),
})

export type TenantScriptInput = v.infer<typeof request>
type FailureCode = 'invalid_input' | 'invalid_script' | 'invalid_result' | 'timeout' | 'execution_failed' | 'sandbox_unavailable'
type Failure = { readonly ok: false; readonly code: FailureCode }
export type TenantScriptResult = { readonly ok: true; readonly outputJson: string } | Failure
export type TenantScriptCheckResult = { readonly ok: true } | Failure

function failure(code: FailureCode): Failure {
  return { ok: false, code }
}

interface PreparedScript {
  readonly scope: Scope
  readonly context: QuickJSContext
  readonly bootstrap: QuickJSHandle
  readonly entry: QuickJSHandle
}

type SandboxModule = Awaited<ReturnType<typeof getQuickJS>>
type Spend = (steps: number) => boolean
export type TenantScriptEvaluator = (input: TenantScriptInput, spend?: Spend) => TenantScriptResult

async function loadSandbox(): Promise<SandboxModule | null> {
  try {
    return await getQuickJS()
  } catch {
    return null
  }
}

function inSandbox<Result>(wasm: SandboxModule | null, source: string, run: (script: PreparedScript) => Result,
  spend?: Spend): Result | Failure {
  if (!wasm) return failure('sandbox_unavailable')

  let deadline = Number.POSITIVE_INFINITY
  let exhaustedBudget = false
  const interrupted = () => exhaustedBudget || performance.now() >= deadline
  try {
    return Scope.withScope(scope => {
      const runtime = scope.manage(wasm.newRuntime())
      runtime.setMemoryLimit(memoryLimit)
      runtime.setMaxStackSize(256 * 1_024)
      runtime.setInterruptHandler(() => {
        if (interrupted()) return true
        if (deadline !== Number.POSITIVE_INFINITY && spend?.(100) === false) exhaustedBudget = true
        return exhaustedBudget
      })
      const context = scope.manage(runtime.newContext())
      const bootstrap = scope.manage(context.evalCode(guestBootstrap, 'sandbox-bootstrap.js', { type: 'global' }))
      if (bootstrap.error) return failure('sandbox_unavailable')

      deadline = performance.now() + timeLimitMs
      const module = scope.manage(context.evalCode(source, 'tenant-script.mjs', { type: 'module' }))
      if (interrupted()) return failure('timeout')
      if (module.error) return failure('invalid_script')
      const entry = scope.manage(context.getProp(module.value, 'default'))
      if (context.typeof(entry) !== 'function') return failure('invalid_script')
      const result = run({ scope, context, bootstrap: bootstrap.value, entry })
      return interrupted() ? failure('timeout') : result
    })
  } catch {
    return failure(interrupted() ? 'timeout' : 'execution_failed')
  }
}

export async function checkTenantScript(source: string): Promise<TenantScriptCheckResult> {
  if (!sourceSchema.safeParse(source).success) return failure('invalid_input')
  return inSandbox(await loadSandbox(), source, ({ scope, context, bootstrap, entry }) => {
    const check = scope.manage(context.getProp(bootstrap, 'check'))
    const result = scope.manage(context.callFunction(check, context.undefined, entry))
    return !result.error && context.eq(result.value, context.true) ? { ok: true as const } : failure('invalid_script')
  })
}

function parseInput(input: TenantScriptInput): TenantScriptInput | null {
  const parsed = request.safeParse(input)
  if (!parsed.success || utf8.encode(parsed.data.inputJson).length > maxJsonBytes) return null
  try {
    JSON.parse(parsed.data.inputJson)
    return parsed.data
  } catch {
    return null
  }
}

function evaluate(loaded: SandboxModule | null, { source, inputJson, locale }: TenantScriptInput, spend?: Spend): TenantScriptResult {
  return inSandbox(loaded, source, ({ scope, context, bootstrap, entry }) => {
    const json = scope.manage(context.newString(inputJson))
    const language = scope.manage(context.newString(locale))
    const run = scope.manage(context.getProp(bootstrap, 'run'))
    const result = scope.manage(context.callFunction(run, context.undefined, entry, json, language))
    if (result.error) return failure('execution_failed')
    if (context.typeof(result.value) !== 'string') return failure('invalid_result')
    const outputJson = context.getString(result.value)
    if (utf8.encode(outputJson).length > maxJsonBytes) return failure('invalid_result')
    return { ok: true as const, outputJson }
  }, spend)
}

export async function createTenantScriptEvaluator(): Promise<TenantScriptEvaluator> {
  const loaded = await loadSandbox()
  return (input, spend) => {
    const script = parseInput(input)
    return script ? evaluate(loaded, script, spend) : failure('invalid_input')
  }
}

export async function runTenantScript(input: TenantScriptInput): Promise<TenantScriptResult> {
  const script = parseInput(input)
  return script ? evaluate(await loadSandbox(), script) : failure('invalid_input')
}

export { createTenantExpressionFunctions, tenantConditionExpressionSignature, tenantExpressionSignature } from './functions.js'
export type { TenantScriptSource, TenantScriptSource as TenantExpressionScript } from './functions.js'
export { createTenantValidators, tenantValidatorParamsSchema } from './validators.js'
