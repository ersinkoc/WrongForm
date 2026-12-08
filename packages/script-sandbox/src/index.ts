import { v } from '@oxog/vld'
import { getQuickJS, Scope } from 'quickjs-emscripten'
import { guestBootstrap } from './guest-bootstrap.js'

const maxSourceBytes = 32 * 1_024
const maxJsonBytes = 64 * 1_024
const memoryLimit = 16 * 1_024 * 1_024
const timeLimitMs = 50
const utf8 = new TextEncoder()
const request = v.strictObject({
  source: v.string().min(1).max(maxSourceBytes),
  inputJson: v.string().min(1).max(maxJsonBytes),
  locale: v.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,62}$/u),
})

export type TenantScriptInput = v.infer<typeof request>
type FailureCode = 'invalid_input' | 'invalid_script' | 'invalid_result' | 'timeout' | 'execution_failed' | 'sandbox_unavailable'
export type TenantScriptResult = { readonly ok: true; readonly outputJson: string }
  | { readonly ok: false; readonly code: FailureCode }

function failure(code: FailureCode): TenantScriptResult {
  return { ok: false, code }
}

export async function runTenantScript(input: TenantScriptInput): Promise<TenantScriptResult> {
  const parsed = request.safeParse(input)
  if (!parsed.success) return failure('invalid_input')
  const { source, inputJson, locale } = parsed.data
  if (utf8.encode(source).length > maxSourceBytes || utf8.encode(inputJson).length > maxJsonBytes) return failure('invalid_input')
  try {
    JSON.parse(inputJson)
  } catch {
    return failure('invalid_input')
  }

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

      const json = scope.manage(context.newString(inputJson))
      const language = scope.manage(context.newString(locale))
      deadline = performance.now() + timeLimitMs
      const module = scope.manage(context.evalCode(source, 'tenant-script.mjs', { type: 'module' }))
      if (timedOut()) return failure('timeout')
      if (module.error) return failure('invalid_script')
      const entry = scope.manage(context.getProp(module.value, 'default'))
      if (context.typeof(entry) !== 'function') return failure('invalid_script')
      const result = scope.manage(context.callFunction(bootstrap.value, context.undefined, entry, json, language))
      if (timedOut()) return failure('timeout')
      if (result.error) return failure('execution_failed')
      if (context.typeof(result.value) !== 'string') return failure('invalid_result')
      const outputJson = context.getString(result.value)
      if (utf8.encode(outputJson).length > maxJsonBytes) return failure('invalid_result')
      return { ok: true, outputJson }
    })
  } catch {
    return failure(timedOut() ? 'timeout' : 'execution_failed')
  }
}
