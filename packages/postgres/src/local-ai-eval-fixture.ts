import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { v } from '@oxog/vld'
import { createOllamaTransport, createWrongformKernel } from '@wrongform/kernel'
import type { DatabasePool, DatabasePools, WrongformKernel } from '@wrongform/kernel'
import { createTenantAi } from '@wrongform/server'

const ollama = { id: 'ai-ollama', package: '@wrongform/plugin-ai-ollama', version: '0.1.0', trust: 'core' } as const
const catalog = v.object({ models: v.array(v.object({ model: v.string(), digest: v.string().regex(/^[a-f0-9]{64}$/u) })) })

async function modelDigest(transport: ReturnType<typeof createOllamaTransport>, selected: string) {
  const response = await transport.listModels(AbortSignal.timeout(10_000))
  if (!response.ok) throw new Error('The local reference model catalog could not be read')
  const match = catalog.parse(await response.json()).models.find(entry => entry.model === selected)
  if (!match) throw new Error('Install the selected reference model in the local Ollama instance first')
  return match.digest
}

interface Options {
  readonly pool: DatabasePool
  readonly database: DatabasePools
  readonly tenantId: string
  readonly model: string | undefined
}
interface Runtime {
  readonly kernel: WrongformKernel
  readonly gateway: ReturnType<typeof createTenantAi> | undefined
  readonly digest: string | undefined
}

export async function withLocalAiEval({ pool, database, tenantId, model }: Options, run: (runtime: Runtime) => Promise<void>) {
  if (model && process.env.WRONGFORM_OLLAMA_CLOUD_DISABLED !== 'true') throw new Error('The reference instance must have its cloud features disabled')
  const transport = model ? createOllamaTransport({ origin: 'http://127.0.0.1:11434', address: '127.0.0.1', cloudDisabled: true }) : undefined
  const digest = transport && model ? await modelDigest(transport, model) : undefined
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-local-ai-eval-'))
  try {
    if (model) {
      await pool.query(`UPDATE core.plans p SET limits = jsonb_set(p.limits, '{aiTokensPerMonth}', '2000000'::jsonb)
        FROM core.tenants t WHERE t.id = $1 AND p.id = t.plan_id`, [tenantId])
      await pool.query('UPDATE core.tenants SET settings = $2::jsonb WHERE id = $1', [tenantId, { ai: { provider: 'ai-ollama/chat', model } }])
    }
    if (transport) {
      await mkdir(join(directory, 'node_modules', '@wrongform'), { recursive: true })
      await symlink(fileURLToPath(new URL('../../../plugins/ai-ollama/', import.meta.url)), join(directory, 'node_modules', ollama.package), 'junction')
      const { id, ...locked } = ollama
      await writeFile(join(directory, 'wrongform.plugins.lock.json'), JSON.stringify({ version: 1, plugins: { [id]: { ...locked, permissions: [] } } }))
    }
    const kernel = await createWrongformKernel({ directory, database, installationPool: pool, plugins: transport ? [ollama] : [],
      ...(transport && { corePackages: new Map([[ollama.id, ollama.package]]), ollamaTransport: transport }),
      hookLogger: { warn() {}, error() {} },
    })
    try {
      if (transport) {
        if (kernel.plugins.status(ollama.id)?.state !== 'ready') throw new Error('The isolated Ollama provider failed to start')
        await pool.query('INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,$2,true)', [tenantId, ollama.id])
      }
      await run({ kernel, gateway: transport ? createTenantAi({ database, kernel }) : undefined, digest })
      if (transport && model && await modelDigest(transport, model) !== digest) throw new Error('The reference model changed during evaluation')
    } finally { await kernel.stop() }
  } finally { await rm(directory, { force: true, recursive: true }) }
}
