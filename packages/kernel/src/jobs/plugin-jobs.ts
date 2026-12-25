import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { v } from '@oxog/vld'
import type { EnqueueJobOptions } from '@wrongform/plugin-sdk'
import type { RequestContextStore } from '../context/request-context.js'
import type { DatabasePools } from '../db/pools.js'
import { WfError } from '../errors.js'
import type { EnabledPluginIds, RegisteredContribution, Registry } from '../registry/registry.js'
import type { JobDefinition, JobOwner } from './definition.js'
import { stableJobId } from './id.js'
import type { JobExecution, PluginJobQueue } from './queue.js'

const optionsSchema = v.strictObject({
  startAfter: v.date().exactOptional(),
  singletonKey: v.string().min(1).max(200).exactOptional(),
})
const tenantIdSchema = v.string().regex(/^tnt_[0-9A-HJKMNP-TV-Z]{26}$/)
const workSchema = v.union([
  v.strictObject({ kind: v.literal('run'), tenantId: tenantIdSchema.nullable(), requestId: v.string().min(1), payload: v.unknown() }),
  v.strictObject({ kind: v.literal('cron') }),
])
const cronTenant = v.strictObject({ tenant_id: tenantIdSchema })
const CRON_BATCH_SIZE = 500

interface ExecutionScope {
  readonly signal: AbortSignal
  open: boolean
}

interface LocalWorker {
  cron: string | undefined
  stop(): Promise<void>
}

export class PluginJobs {
  readonly #prepared = new Map<string, Promise<void>>()
  readonly #workers = new Map<string, LocalWorker>()
  readonly #execution = new AsyncLocalStorage<ExecutionScope>()
  #report: ((stage: 'execute') => void) | undefined
  #generation = 0
  #refreshing: Promise<void> = Promise.resolve()
  #stopping: Promise<void> | undefined

  constructor(
    private readonly definitions: Registry<JobDefinition>,
    private readonly requests: RequestContextStore,
    private readonly enabledPluginIds: EnabledPluginIds,
    private readonly queue?: PluginJobQueue,
    private readonly database?: DatabasePools,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async enqueue(owner: JobOwner, name: string, input: unknown, options: EnqueueJobOptions = {}): Promise<string> {
    const request = this.requests.require()
    const execution = this.#execution.getStore()
    this.#assertExecution(execution)
    const definition = this.definitions.get(`${owner.id}/${name}`)
    if (!definition) throw new WfError('job.not_found', 'Job is not defined by this plugin')
    const checked = optionsSchema.safeParse(options)
    if (!checked.success) throw new WfError('job.invalid_options', 'Invalid job enqueue options')
    const { startAfter, singletonKey } = checked.data
    const payload = definition.checkInput(input)
    const queue = this.#requireQueue()
    if (!await this.#enabled(definition, request.tenantId)) {
      throw new WfError('plugin.permission_denied', 'Job requires an active plugin scope')
    }
    await this.#prepare(definition.queueName, queue)
    this.#assertExecution(execution)
    if (this.definitions.get(definition.fullName) !== definition) {
      throw new WfError('plugin.permission_denied', 'The job definition has expired')
    }
    const scope = request.tenantId === null ? 'platform' : `tenant:${request.tenantId}`
    const id = await queue.send(definition.queueName, {
      kind: 'run', tenantId: request.tenantId, requestId: request.requestId, payload,
    }, {
      ...this.#attemptOptions(definition),
      singletonKey: singletonKey === undefined ? `unique:${randomUUID()}` : `${scope}:${singletonKey}`,
      ...(startAfter === undefined ? {} : { startAfter }),
    })
    if (!id) throw new WfError('conflict.job_singleton', 'A job already holds this singleton key')
    return id
  }

  async startWorker(report: (stage: 'execute') => void): Promise<void> {
    if (this.#report) throw new WfError('job.worker_started', 'Plugin job worker is already running')
    this.#requireQueue()
    this.#generation++
    this.#report = report
    try {
      await this.refreshWorker()
    } catch (error) {
      try {
        await this.stopWorker()
      } catch (cleanup) {
        throw new AggregateError([error, cleanup], 'Plugin job startup and cleanup failed', { cause: cleanup })
      }
      throw error
    }
  }

  refreshWorker(): Promise<void> {
    const generation = this.#generation
    if (!this.#report) return Promise.resolve()
    const run = this.#refreshing.then(() => this.#reconcileWorker(generation))
    this.#refreshing = run.catch(() => {})
    return run
  }

  async #reconcileWorker(generation: number): Promise<void> {
    const activeRun = () => this.#report !== undefined && this.#generation === generation
    if (!activeRun()) return
    const queue = this.#requireQueue()
    const obsoleteSchedules = new Set(await queue.listCronQueues())
    if (!activeRun()) return
    const active = new Set<string>()
    for (const definition of this.definitions.list()) {
      if (!activeRun()) return
      const { queueName, fullName, options: { cron } } = definition
      active.add(queueName)
      let worker = this.#workers.get(queueName)
      if (!worker) {
        await this.#prepare(queueName, queue)
        if (!activeRun()) return
        const stop = await queue.work(queueName, async job => {
          try {
            const current = this.definitions.get(fullName)
            if (current) await this.#execute(current, job, queue)
          } catch {
            this.#report?.('execute')
            throw new Error('Plugin job failed')
          }
        })
        if (!activeRun()) {
          await stop()
          return
        }
        worker = { stop, cron: undefined }
        this.#workers.set(queueName, worker)
      }
      if (cron !== undefined) {
        if (cron !== worker.cron || !obsoleteSchedules.has(queueName)) await queue.configureCron(queueName, cron)
        if (!activeRun()) return
        obsoleteSchedules.delete(queueName)
      }
      worker.cron = cron
    }
    for (const name of obsoleteSchedules) {
      if (!activeRun()) return
      await queue.configureCron(name, null)
    }
    for (const [name, worker] of this.#workers) {
      if (!activeRun()) return
      if (active.has(name)) continue
      this.#workers.delete(name)
      await worker.stop()
    }
  }

  async stopWorker(): Promise<void> {
    if (this.#stopping && !this.#report) return this.#stopping
    this.#generation++
    this.#report = undefined
    const workers = [...this.#workers.values()]
    this.#workers.clear()
    const stop = (async () => {
      const results = await Promise.allSettled(workers.map(async worker => worker.stop()))
      const errors = results.flatMap(result => result.status === 'rejected' ? [result.reason] : [])
      if (errors.length) throw new AggregateError(errors, 'Plugin job worker shutdown failed')
    })()
    this.#stopping = stop
    try {
      await stop
    } finally {
      if (this.#stopping === stop) this.#stopping = undefined
    }
  }

  async #execute(definition: RegisteredContribution<JobDefinition>, job: JobExecution, queue: PluginJobQueue): Promise<void> {
    job.signal.throwIfAborted()
    const data = workSchema.parse(job.data)
    if (data.kind === 'cron') {
      if (definition.options.cron !== undefined) await this.#runCron(definition, job, queue)
      return
    }
    if (!await this.#enabled(definition, data.tenantId) || this.definitions.get(definition.fullName) !== definition) return

    const scope: ExecutionScope = { signal: job.signal, open: true }
    const now = this.now()
    try {
      job.signal.throwIfAborted()
      await this.#execution.run(scope, () => this.requests.run({
        tenantId: data.tenantId, requestId: data.requestId, now, locale: 'en',
        actor: { kind: 'plugin', id: definition.pluginId }, permissions: { tenant: new Set(), workspaces: new Map() },
      }, () => definition.execute(data.payload, { id: job.id, tenantId: data.tenantId, now: new Date(now), signal: job.signal })))
    } finally {
      scope.open = false
    }
    job.signal.throwIfAborted()
  }

  async #runCron(definition: RegisteredContribution<JobDefinition>, job: JobExecution, queue: PluginJobQueue): Promise<void> {
    if (!this.database) throw new WfError('job.database_unavailable', 'Cron requires a platform database connection')
    await this.database.withPlatform('jobs', async tx => {
      let after = ''
      for (;;) {
        job.signal.throwIfAborted()
        const rows = await tx.query(`
          SELECT subscription.tenant_id FROM core.tenant_plugins AS subscription
          JOIN core.tenants AS tenant ON tenant.id = subscription.tenant_id AND tenant.status = 'active'
          WHERE subscription.plugin_id = $1 AND subscription.enabled AND subscription.tenant_id > $2
            AND EXISTS (SELECT 1 FROM core.effective_tenant_plugins(subscription.tenant_id) AS active WHERE active.plugin_id = $1)
          ORDER BY subscription.tenant_id LIMIT ${CRON_BATCH_SIZE}
        `, [definition.pluginId, after])
        const tenants = rows.map(row => cronTenant.parse(row).tenant_id)
        const jobs = tenants.map(tenantId => {
          const id = stableJobId(job.id, tenantId)
          return {
            id, singletonKey: `cron:${id}`, ...this.#attemptOptions(definition),
            data: { kind: 'run', tenantId, requestId: job.id, payload: {} },
          }
        })
        if (jobs.length) await queue.writeCronJobs(definition.queueName, jobs, tx)
        if (tenants.length < CRON_BATCH_SIZE) break
        after = tenants.at(-1) ?? after
      }
      job.signal.throwIfAborted()
    })
  }

  #attemptOptions({ options: { retryLimit, expireInSeconds } }: JobDefinition) {
    return {
      ...(retryLimit === undefined ? {} : { retryLimit }),
      ...(expireInSeconds === undefined ? {} : { expireInSeconds }),
    }
  }

  async #enabled(definition: RegisteredContribution<JobDefinition>, tenantId: string | null): Promise<boolean> {
    return tenantId === null ? definition.trust === 'core' : (await this.enabledPluginIds(tenantId)).has(definition.pluginId)
  }

  #assertExecution(execution: ExecutionScope | undefined): void {
    if (!execution) return
    if (!execution.open) throw new WfError('job.context_closed', 'The originating job has ended')
    execution.signal.throwIfAborted()
  }

  async #prepare(name: string, queue: PluginJobQueue): Promise<void> {
    const pending = this.#prepared.get(name) ?? queue.ensurePluginQueue(name)
    this.#prepared.set(name, pending)
    try {
      await pending
    } catch (error) {
      if (this.#prepared.get(name) === pending) this.#prepared.delete(name)
      throw error
    }
  }

  #requireQueue(): PluginJobQueue {
    if (!this.queue) throw new WfError('job.queue_unavailable', 'Plugin jobs require a queue connection')
    return this.queue
  }
}
