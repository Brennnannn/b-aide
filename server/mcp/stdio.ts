/**
 * B-aide's MCP server as an agent session sees it (planning/language.md, Agent tools): a thin
 * stdio layer over the local API. Claude Code starts it from the session's `mcp.json`; it lists
 * the tools of the session's role and forwards each call to `/api/agent/<session>/…`, where code
 * checks and acts on it. Built on its own by `electron/build.mjs` into `dist-electron/mcp.js`,
 * and run with Electron's (or Node's) own runtime, so it needs nothing installed.
 *
 * MCP over stdio is newline-delimited JSON-RPC 2.0; only the few methods a tools-only server
 * answers are handled here.
 */
import { request } from 'node:http'
import { createInterface } from 'node:readline'

const api = process.env.B_AIDE_API ?? ''
const session = process.env.B_AIDE_SESSION ?? ''
const token = process.env.B_AIDE_TOKEN ?? ''

type Rpc = { jsonrpc: '2.0'; id?: number | string; method: string; params?: Record<string, unknown> }

const write = (message: unknown) => process.stdout.write(JSON.stringify(message) + '\n')

/**
 * A call to the local API with no time limit: `submit` and `try_rule` wait for checks that can
 * take as long as a test suite. (fetch would give up on headers after five minutes.)
 */
function call(path: string, body?: unknown): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const url = new URL(`/api/agent/${encodeURIComponent(session)}${path}`, api)
    const payload = body === undefined ? undefined : JSON.stringify(body)
    const req = request(
      url,
      {
        method: payload === undefined ? 'GET' : 'POST',
        headers: { 'X-B-aide-Token': token, ...(payload !== undefined ? { 'Content-Type': 'application/json' } : {}) },
        timeout: 0,
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
          } catch (error) {
            reject(error)
          }
        })
      },
    )
    req.on('error', reject)
    if (payload !== undefined) req.write(payload)
    req.end()
  })
}

async function handle(message: Rpc) {
  const reply = (result: unknown) => message.id !== undefined && write({ jsonrpc: '2.0', id: message.id, result })
  const fail = (code: number, text: string) => message.id !== undefined && write({ jsonrpc: '2.0', id: message.id, error: { code, message: text } })
  switch (message.method) {
    case 'initialize':
      return reply({
        protocolVersion: (message.params?.protocolVersion as string | undefined) ?? '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'b-aide', version: '0.0.0' },
      })
    case 'ping':
      return reply({})
    case 'tools/list':
      return reply(await call('/tools'))
    case 'tools/call': {
      try {
        return reply(await call('/call', { name: message.params?.name, arguments: message.params?.arguments ?? {} }))
      } catch (error) {
        return reply({ content: [{ type: 'text', text: `B-aide couldn't be reached: ${String(error)}` }], isError: true })
      }
    }
    default:
      if (message.id !== undefined) fail(-32601, `Method not found: ${message.method}`)
  }
}

createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return
  let message: Rpc
  try {
    message = JSON.parse(line) as Rpc
  } catch {
    return write({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })
  }
  handle(message).catch((error: unknown) => {
    if (message.id !== undefined) write({ jsonrpc: '2.0', id: message.id, error: { code: -32603, message: String(error) } })
  })
})
