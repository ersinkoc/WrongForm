import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { v } from '@oxog/vld'
import type { createHttpApp } from '@wrongform/server'

export type InteropClient = 'claude' | 'sdk'
const execute = promisify(execFile)
const sdkDriver = fileURLToPath(new URL('./mcp-interop-sdk.mjs', import.meta.url))
const toolRpc = v.object({ method: v.literal('tools/call'), params: v.object({ name: v.string() }) })
const toolReply = v.object({ result: v.object({ structuredContent: v.record(v.string(), v.unknown()), isError: v.boolean().exactOptional() }) })
const claudePrompt = [
  'Run the following synthetic end-to-end test through the wrongform MCP tools only.',
  'List the form workspaces. Create a form titled MCP acceptance intake in the first workspace.',
  'For creation use source kind description, prompt "Create a form with a public note and a private note.", and idempotency key acceptance-create.',
  'Call get_form with includeSchema true and find the node with key public_note.',
  'Make a single operation: kind node.set, that nodeId, path ["label","en"], value "Reviewed public note".',
  'Propose the operation against the saved draft revision then apply the exact operation with the returned confirmation and idempotency key acceptance-apply.',
  'Publish the new draft revision using idempotency key acceptance-publish.',
  'This is a test with synthetic data. Complete the tool calls without asking the user for input.',
].join(' ')
const authorTools = ['list_form_workspaces', 'create_form', 'get_form', 'propose_form_changes', 'apply_form_changes', 'publish_form']
const queryTools = ['query_submissions', 'get_submission']

export async function runMcpInteropClient({ client, app, path, key, inspect, afterTool }: {
  readonly client: InteropClient
  readonly app: ReturnType<typeof createHttpApp>
  readonly path: URL
  readonly key: string
  readonly inspect: (body: string) => void
  readonly afterTool: (name: string, result: Readonly<Record<string, unknown>>) => Promise<void>
}) {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-mcp-interop-'))
  let bridgeError: unknown
  let publishedFormId: string | undefined
  const attempts: string[] = []
  const server = createServer(async (req, res) => {
    try {
      if (req.url !== path.pathname) return res.writeHead(404).end()
      const headers = new Headers()
      for (const [name, value] of Object.entries(req.headers)) {
        if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(', ') : value)
      }
      const chunks = []
      for await (const chunk of req) chunks.push(Buffer.from(chunk))
      const body = Buffer.concat(chunks).toString('utf8')
      const reply = await app.fetch(new Request(path, { method: req.method ?? 'GET', headers, ...(body.length > 0 && { body }) }))
      const content = await reply.text()
      inspect(content)
      if (body && content && reply.ok) {
        const tool = toolRpc.safeParse(JSON.parse(body))
        const output = tool.success ? toolReply.safeParse(JSON.parse(content)) : undefined
        if (tool.success) {
          const { name } = tool.data.params
          attempts.push(name + (output?.success && !output.data.result.isError ? ': ok' : ': error'))
          if (output?.success && !output.data.result.isError) {
            const result = output.data.result.structuredContent
            await afterTool(name, result)
            if (name === 'publish_form') publishedFormId = v.string().parse(result.formId)
          }
        }
      }
      res.writeHead(reply.status, Object.fromEntries(reply.headers)).end(content)
    } catch (error) {
      bridgeError ??= error
      res.writeHead(500).end()
    }
  })
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Expected a loopback TCP listener')
    const config = join(directory, 'mcp.json')
    await writeFile(config, JSON.stringify({ mcpServers: { wrongform: {
      type: 'http', url: 'http://127.0.0.1:' + address.port + path.pathname, headers: { Authorization: 'Bearer ' + key },
    } } }), { mode: 0o600 })
    try {
      if (client === 'sdk') {
        const cwd = resolve(process.env.WRONGFORM_MCP_SDK_DIRECTORY ?? '')
        await execute(process.execPath, [sdkDriver, config], { cwd, timeout: 60_000 })
      } else {
        async function runClaude(prompt: string, tools: readonly string[]) {
          const allowed = tools.map(tool => 'mcp__wrongform__' + tool).join(',')
          const { stdout } = await execute('claude', ['--print', '--no-session-persistence', '--no-chrome', '--setting-sources', '',
            '--strict-mcp-config', '--mcp-config', config, '--tools', '', '--permission-mode', 'dontAsk',
            '--allowedTools', allowed, '--model', 'haiku', '--max-budget-usd', '0.30', '--output-format', 'json',
            '--', prompt], { cwd: directory, timeout: 60_000 })
          const result = v.object({ is_error: v.boolean(), subtype: v.string(), result: v.string().exactOptional(), permission_denials: v.array(v.object({ tool_name: v.string() })).exactOptional() }).parse(JSON.parse(stdout))
          if (result.is_error) throw new Error('Claude Code failed: ' + result.subtype)
          return { result: result.result?.replaceAll(key, '[redacted]'), denials: result.permission_denials }
        }
        await runClaude(claudePrompt, authorTools)
        if (!publishedFormId) throw new Error('Claude Code did not publish the synthetic form: ' + attempts.join(', '))
        const diagnostic = await runClaude(
          'Use the WrongForm query_submissions MCP tool for synthetic form ' + publishedFormId +
          '. Set query columns to ["values.public_note"]. Then call get_submission with the ID of the returned item. Report the visible note.',
          queryTools,
        )
        for (const name of queryTools) {
          if (!attempts.includes(name + ': ok')) throw new Error('Claude Code did not complete ' + name + ': ' + attempts.join(', ') + ' ' + JSON.stringify(diagnostic))
        }
      }
    } catch (error) {
      throw bridgeError ?? error
    }
    if (bridgeError) throw bridgeError
  } finally {
    server.closeAllConnections()
    if (server.listening) await new Promise<void>((done, fail) => server.close(error => error ? fail(error) : done()))
    await rm(directory, { recursive: true, force: true })
  }
}
