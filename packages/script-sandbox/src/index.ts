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

async function prepareScript<Result>(source: string, run: (script: PreparedScript) => Result): Promise<Result | Failure> {
  let wasm: Awaited<ReturnType<typeof getQuickJS>>
  try {
    wasm = await getQuickJS()
  } catch {
    return failure('sandbox_unavailable')
  }

  let deadline = Number.POSITIVE_INFINITY
  const timedOut = () => performance.now() >= deadline
  try {
    return Scope.withScope(scope => {
      const runtime = scope.manage(wasm.newRuntime())
      runtime.setMemoryLimit(memoryLimit)
      runtime.setMaxStackSize(256 * 1_024)
      runtime.setInterruptHandler(timedOut)
      const context = scope.manage(runtime.newContext())
      const bootstrap = scope.manage(context.evalCode(guestBootstrap, 'sandbox-bootstrap.js', { type: 'global' }))
      if (bootstrap.error) return failure('sandbox_unavailable')

      deadline = performance.now() + timeLimitMs
      const module = scope.manage(context.evalCode(source, 'tenant-script.mjs', { type: 'module' }))
      if (timedOut()) return failure('timeout')
      if (module.error) return failure('invalid_script')
      const entry = scope.manage(context.getProp(module.value, 'default'))
      if (context.typeof(entry) !== 'function') return failure('invalid_script')
      const result = run({ scope, context, bootstrap: bootstrap.value, entry })
      return timedOut() ? failure('timeout') : result
    })
  } catch {
    return failure(timedOut() ? 'timeout' : 'execution_failed')
  }
}

export async function checkTenantScript(source: string): Promise<TenantScriptCheckResult> {
  if (!sourceSchema.safeParse(source).success) return failure('invalid_input')
  return prepareScript(source, ({ scope, context, bootstrap, entry }) => {
    const check = scope.manage(context.getProp(bootstrap, 'check'))
    const result = scope.manage(context.callFunction(check, context.undefined, entry))
    return !result.error && context.eq(result.value, context.true) ? { ok: true as const } : failure('invalid_script')
  })
}

export async function runTenantScript(input: TenantScriptInput): Promise<TenantScriptResult> {
  const parsed = request.safeParse(input)
  if (!parsed.success) return failure('invalid_input')
  const { source, inputJson, locale } = parsed.data
  if (utf8.encode(inputJson).length > maxJsonBytes) return failure('invalid_input')
  try {
    JSON.parse(inputJson)
  } catch {
    return failure('invalid_input')
  }

  return prepareScript(source, ({ scope, context, bootstrap, entry }) => {
    const json = scope.manage(context.newString(inputJson))
    const language = scope.manage(context.newString(locale))
    const run = scope.manage(context.getProp(bootstrap, 'run'))
    const result = scope.manage(context.callFunction(run, context.undefined, entry, json, language))
    if (result.error) return failure('execution_failed')
    if (context.typeof(result.value) !== 'string') return failure('invalid_result')
    const outputJson = context.getString(result.value)
    if (utf8.encode(outputJson).length > maxJsonBytes) return failure('invalid_result')
    return { ok: true as const, outputJson }
  })
}
