// Tes MCP server memakai klien MCP resmi lewat stdio — sama seperti Claude Desktop/Cursor.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { createServer as createMcpServer, loadConfig, toJsonSchema, validateArgs } from '../mcp-server.js'
import { probeCdp } from '../lib/locate.js'
import { browserExecutableAvailable, freePort, killBrowserOnPort } from './helpers.js'

const BIN = process.env.HELIUM_TEST_BIN || chromium.executablePath()
const browserTest = (name, fn) => test(name, async (t) => {
  if (!browserExecutableAvailable(BIN)) {
    t.skip('Chromium executable is not installed; set HELIUM_TEST_BIN to run browser tests')
    return
  }
  return fn(t)
})
let PORT
const SERVER = fileURLToPath(new URL('../mcp-server.js', import.meta.url))

let http, base, profile, client, transport
let elicitAnswer = 'approve' // jawaban "pengguna" untuk dialog persetujuan
const elicitMessages = []

before(async () => {
  http = createServer((req, res) => {
    res.setHeader('content-type', 'text/html')
    res.end(`<!doctype html><title>Toko MCP</title><main><h1>Toko MCP</h1>
      <form onsubmit="event.preventDefault();document.getElementById('o').textContent='Hasil: '+this.q.value">
      <input name="q" aria-label="Cari produk"><button>Cari</button></form><p id="o">-</p></main>`)
  })
  await new Promise((r) => http.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${http.address().port}`
  profile = mkdtempSync(join(tmpdir(), 'helium-mcp-'))
  PORT = await freePort()
  transport = new StdioClientTransport({
    command: process.execPath,
    args: [SERVER],
    env: {
      ...process.env,
      HELIUM_CDP_URL: `http://127.0.0.1:${PORT}`,
      HELIUM_PATH: BIN,
      HELIUM_PROFILE: profile,
      HELIUM_EXTRA_ARGS: '--headless=new --no-sandbox --window-size=1200,800',
      HELIUM_BLOCKED_DOMAINS: 'bank.example, judi.example',
      HELIUM_WORK_DIR: join(profile, 'work'),
      HELIUM_VISION: 'true',
    },
    stderr: 'pipe',
  })
  client = new Client({ name: 'test-client', version: '1.0.0' }, { capabilities: { elicitation: { form: {} } } })
  client.setRequestHandler(ElicitRequestSchema, async (req) => {
    elicitMessages.push(req.params.message)
    if (elicitAnswer === 'approve') return { action: 'accept', content: { approve: true } }
    if (elicitAnswer === 'uncheck') return { action: 'accept', content: { approve: false } }
    return { action: 'decline' }
  })
  await client.connect(transport)
})

after(async () => {
  await client?.close()
  try { killBrowserOnPort(PORT) } catch {}
  http?.close()
  await new Promise((r) => setTimeout(r, 500))
  try { rmSync(profile, { recursive: true, force: true, maxRetries: 3 }) } catch {}
})

const text = (res) => res.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n')

test('unit: env config, schema conversion, validation', () => {
  const cfg = loadConfig({ HELIUM_BLOCKED_DOMAINS: 'a.com, b.com', HELIUM_AUTO_LAUNCH: 'false', HELIUM_MAX_TEXT_CHARS: '900' })
  assert.deepEqual(cfg.blockedDomains, ['a.com', 'b.com'])
  assert.equal(cfg.autoLaunch, false)
  assert.equal(cfg.maxTextChars, 900)
  assert.equal(cfg.cdpUrl, 'http://127.0.0.1:9222')
  const schema = toJsonSchema({ ref: { type: 'integer', required: true }, submit: { type: 'boolean' } })
  assert.deepEqual(schema.required, ['ref'])
  assert.equal(schema.additionalProperties, false)
  assert.deepEqual(validateArgs({ ref: { type: 'integer', required: true } }, { ref: 1.5, x: 1 }),
    ['unknown argument "x"', '"ref" must be integer'])
  const arr = { paths: { type: 'array', items: { type: 'string' }, required: true } }
  assert.deepEqual(validateArgs(arr, { paths: ['a.jpg'] }), [])
  assert.deepEqual(validateArgs(arr, { paths: 'a.jpg' }), ['"paths" must be array'])
  const full = loadConfig({ HELIUM_UPLOAD_DIRS: '~/Dokumen, ~/Gambar', HELIUM_DIALOG_POLICY: 'dismiss',
    HELIUM_ALLOW_EVALUATE: 'false', HELIUM_REQUIRE_APPROVAL: 'helium_evaluate,helium_upload', HELIUM_APPROVAL_FALLBACK: 'deny' })
  assert.deepEqual(full.extraUploadDirs, ['~/Dokumen', '~/Gambar'])
  assert.equal(full.dialogPolicy, 'dismiss')
  assert.equal(full.allowEvaluate, false)
  assert.deepEqual(full.requireApproval, ['helium_evaluate', 'helium_upload'])
  assert.equal(full.approvalFallback, 'deny')
  assert.equal(loadConfig({}).approvalFallback, 'client')
  assert.equal(loadConfig({}).keepActiveInBackground, true)
  assert.throws(() => loadConfig({ HELIUM_DIALOG_POLICY: 'maybe' }))
})

test('client without elicitation + fallback deny: helium_evaluate is refused before running', async () => {
  const config = loadConfig({ HELIUM_APPROVAL_FALLBACK: 'deny', HELIUM_AUTO_LAUNCH: 'false', HELIUM_CDP_URL: 'http://127.0.0.1:1' })
  const { server } = createMcpServer(config)
  const [a, b] = InMemoryTransport.createLinkedPair()
  const c = new Client({ name: 'no-elicit', version: '1.0.0' })
  await Promise.all([server.connect(a), c.connect(b)])
  const res = await c.callTool({ name: 'helium_evaluate', arguments: { code: '1+1' } })
  assert.equal(res.isError, true)
  assert.match(text(res), /requires user approval/)
  await c.close()
})

test('MCP approval preview marks truncated evaluate code', async () => {
  const config = loadConfig({
    HELIUM_AUTO_LAUNCH: 'false',
    HELIUM_CDP_URL: 'http://127.0.0.1:1',
    HELIUM_REQUIRE_APPROVAL: 'helium_evaluate',
  })
  const { server } = createMcpServer(config)
  const [a, b] = InMemoryTransport.createLinkedPair()
  const c = new Client({ name: 'preview-client', version: '1.0.0' }, { capabilities: { elicitation: { form: {} } } })
  let message = ''
  c.setRequestHandler(ElicitRequestSchema, async (req) => {
    message = req.params.message
    return { action: 'accept', content: { approve: true } }
  })
  await Promise.all([server.connect(a), c.connect(b)])
  const res = await c.callTool({ name: 'helium_evaluate', arguments: { code: 'x'.repeat(2000) } })
  assert.equal(res.isError, true)
  assert.match(message, /truncated; 500 characters omitted/)
  await c.close()
})

test('tabs list does not need approval, but tabs close does by default', async () => {
  const config = loadConfig({ HELIUM_AUTO_LAUNCH: 'false', HELIUM_CDP_URL: 'http://127.0.0.1:1', HELIUM_APPROVAL_FALLBACK: 'deny' })
  const { server } = createMcpServer(config)
  const [a, b] = InMemoryTransport.createLinkedPair()
  const c = new Client({ name: 'tabs-approval', version: '1.0.0' })
  await Promise.all([server.connect(a), c.connect(b)])
  const listed = await c.callTool({ name: 'helium_tabs', arguments: { action: 'list' } })
  assert.equal(listed.isError, true)
  assert.doesNotMatch(text(listed), /requires user approval/)
  assert.match(text(listed), /not reachable/)
  const closed = await c.callTool({ name: 'helium_tabs', arguments: { action: 'close', tabId: 1 } })
  assert.equal(closed.isError, true)
  assert.match(text(closed), /requires user approval/)
  await c.close()
})

test('server exposes the 18 helium tools (vision on) with annotations and instructions', async () => {
  const { tools } = await client.listTools()
  assert.equal(tools.length, 18)
  assert.deepEqual(tools.find((t) => t.name === 'helium_mouse').inputSchema.required, ['action'])
  assert.match(client.getInstructions(), /helium_mouse/)
  assert.equal(tools.find((t) => t.name === 'helium_evaluate').annotations.destructiveHint, true)
  assert.equal(tools.find((t) => t.name === 'helium_upload').inputSchema.properties.paths.type, 'array')
  const open = tools.find((t) => t.name === 'helium_open')
  assert.deepEqual(open.inputSchema.required, ['url'])
  assert.equal(tools.find((t) => t.name === 'helium_read').annotations.readOnlyHint, true)
  assert.match(client.getInstructions(), /helium_open/)
})

browserTest('open → type → result, like a real model would', async () => {
  const opened = await client.callTool({ name: 'helium_open', arguments: { url: base } })
  assert.ok(!opened.isError, text(opened))
  const line = text(opened).split('\n').find((l) => l.includes('"Cari produk"'))
  const ref = Number(line.match(/^\[(\d+)\]/)[1])
  const typed = await client.callTool({ name: 'helium_type', arguments: { ref, text: 'sepatu lari', submit: true } })
  assert.match(text(typed), /Hasil: sepatu lari/)
})

browserTest('screenshot returns an inline image; helium_mouse acts on its coordinates and returns a new one', async () => {
  const res = await client.callTool({ name: 'helium_screenshot', arguments: {} })
  const img = res.content.find((c) => c.type === 'image')
  assert.equal(img.mimeType, 'image/jpeg')
  const buf = Buffer.from(img.data, 'base64')
  assert.equal(buf[0], 0xff); assert.equal(buf[1], 0xd8)
  assert.match(text(res), /numbered boxes/)
  const m = await client.callTool({ name: 'helium_mouse', arguments: { action: 'click', x: 5, y: 5 } })
  assert.ok(!m.isError, text(m))
  assert.ok(m.content.some((c) => c.type === 'image'))
})

test('invalid arguments and blocked domains become tool errors, not crashes', async () => {
  const bad = await client.callTool({ name: 'helium_click', arguments: { ref: 'satu' } })
  assert.equal(bad.isError, true)
  assert.match(text(bad), /"ref" must be integer/)
  const blocked = await client.callTool({ name: 'helium_open', arguments: { url: 'https://www.judi.example' } })
  assert.equal(blocked.isError, true)
  assert.match(text(blocked), /blocked/)
})

browserTest('helium_evaluate asks the user via elicitation: approve', async () => {
  elicitAnswer = 'approve'
  const res = await client.callTool({ name: 'helium_evaluate', arguments: { code: 'document.title' } })
  assert.ok(!res.isError, text(res))
  assert.match(text(res), /"Toko MCP"/)
  assert.match(elicitMessages.at(-1), /helium_evaluate[\s\S]*document\.title/)
})

browserTest('helium_evaluate: user declines or unchecks → tool error, code not run', async () => {
  elicitAnswer = 'decline'
  const res = await client.callTool({ name: 'helium_evaluate', arguments: { code: 'document.title = "DIRETAS"' } })
  assert.equal(res.isError, true)
  assert.match(text(res), /did not approve/)
  elicitAnswer = 'uncheck'
  const res2 = await client.callTool({ name: 'helium_evaluate', arguments: { code: 'document.title = "DIRETAS"' } })
  assert.equal(res2.isError, true)
  elicitAnswer = 'approve'
  const check = await client.callTool({ name: 'helium_evaluate', arguments: { code: 'document.title' } })
  assert.match(text(check), /"Toko MCP"/)
})

browserTest('closing the MCP client leaves Helium running', async () => {
  await client.close()
  await new Promise((r) => setTimeout(r, 500))
  assert.ok(await probeCdp(`http://127.0.0.1:${PORT}`))
  client = null
})
