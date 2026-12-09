#!/usr/bin/env node
// helium-mcp: MCP server (stdio) dengan tool yang SAMA persis dengan plugin DSH.
// Bisa dipakai oleh Claude Desktop, Claude Code, Cursor, VS Code, LM Studio, Codex, dll.
//
//   node mcp-server.js
//
// Konfigurasi lewat environment variable (lihat README) atau file JSON di HELIUM_CONFIG.
// PENTING: stdout dipakai protokol MCP — semua log wajib ke stderr.
import { readFileSync, realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { Config } from './lib/config.js'
import { BrowserSession } from './lib/session.js'
import { createToolSpecs } from './lib/tools.js'

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))
const log = (msg) => process.stderr.write(`[helium-mcp] ${msg}\n`)
const clipPreview = (value, limit = 1500) => {
  const text = String(value ?? '')
  return text.length > limit ? `${text.slice(0, limit)}\n… [truncated; ${text.length - limit} characters omitted]` : text
}

// ---------- konfigurasi ----------

export function loadConfig(env = process.env) {
  let raw = {}
  if (env.HELIUM_CONFIG) raw = JSON.parse(readFileSync(env.HELIUM_CONFIG, 'utf8'))
  const bool = (v) => {
    const value = String(v).trim().toLowerCase()
    if (['1', 'true', 'yes', 'on'].includes(value)) return true
    if (['0', 'false', 'no', 'off'].includes(value)) return false
    throw new Error(`Invalid boolean value: ${v}`)
  }
  const list = (v, sep) => String(v).split(sep).map((s) => s.trim()).filter(Boolean)
  const map = {
    HELIUM_CDP_URL: ['cdpUrl', String],
    HELIUM_BROWSER_TYPE: ['browserType', String],
    HELIUM_BROWSER_PATH: ['browserPath', String],
    HELIUM_PATH: ['heliumPath', String], // deprecated, use HELIUM_BROWSER_PATH
    HELIUM_PROFILE: ['userDataDir', String],
    HELIUM_EXTRA_ARGS: ['extraArgs', (v) => list(v, /\s+/)],
    HELIUM_BLOCKED_DOMAINS: ['blockedDomains', (v) => list(v, ',')],
    HELIUM_AUTO_LAUNCH: ['autoLaunch', bool],
    HELIUM_AUTO_SNAPSHOT: ['autoSnapshot', bool],
    HELIUM_OPEN_IN_NEW_TAB: ['openInNewTab', bool],
    HELIUM_MAX_ELEMENTS: ['maxElements', Number],
    HELIUM_MAX_TEXT_CHARS: ['maxTextChars', Number],
    HELIUM_SCREENSHOT_DIR: ['screenshotDir', String],
    HELIUM_WORK_DIR: ['workDir', String],
    HELIUM_UPLOAD_DIRS: ['extraUploadDirs', (v) => list(v, ',')],
    HELIUM_DOWNLOAD_DIR: ['downloadDir', String],
    HELIUM_DIALOG_POLICY: ['dialogPolicy', String],
    HELIUM_ALLOW_EVALUATE: ['allowEvaluate', bool],
    HELIUM_REQUIRE_APPROVAL: ['requireApproval', (v) => list(v, ',')],
    HELIUM_ALLOW_CLOSE_USER_TABS: ['allowCloseUserTabs', bool],
    HELIUM_ALLOW_REMOTE_CDP: ['allowRemoteCdp', bool],
    HELIUM_KEEP_ACTIVE: ['keepActiveInBackground', bool],
    HELIUM_ACTION_TIMEOUT_MS: ['actionTimeoutMs', Number],
    HELIUM_VISION: ['vision', bool],
    HELIUM_VISION_MAX_WIDTH: ['visionMaxWidth', Number],
    HELIUM_VISION_QUALITY: ['visionQuality', Number],
    HELIUM_VISION_MARKS: ['visionMarks', bool],
    HELIUM_MOUSE_WAIT_MS: ['mouseWaitMs', Number],
  }
  if (env.HELIUM_APPROVAL_FALLBACK) raw.approvalFallback = env.HELIUM_APPROVAL_FALLBACK
  for (const [name, [key, parse]] of Object.entries(map)) {
    if (env[name] !== undefined && env[name] !== '') raw[key] = parse(env[name])
  }
  const fallback = raw.approvalFallback ?? 'client'
  delete raw.approvalFallback
  if (!['client', 'deny'].includes(fallback)) throw new Error('HELIUM_APPROVAL_FALLBACK must be "client" or "deny"')
  return { ...Config(raw), approvalFallback: fallback } // validasi + isi default (skema yang sama dengan plugin DSH)
}

// ---------- konversi skema DSH -> JSON Schema MCP ----------

export function toJsonSchema(parameters) {
  const properties = {}
  const required = []
  for (const [key, { required: req, ...rest }] of Object.entries(parameters)) {
    properties[key] = rest
    if (req) required.push(key)
  }
  return { type: 'object', properties, ...(required.length ? { required } : {}), additionalProperties: false }
}

export function validateArgs(parameters, args) {
  const errors = []
  if (typeof args !== 'object' || args === null || Array.isArray(args)) return ['arguments must be an object']
  for (const key of Object.keys(args)) if (!(key in parameters)) errors.push(`unknown argument "${key}"`)
  for (const [key, p] of Object.entries(parameters)) {
    const v = args[key]
    if (v === undefined || v === null) {
      if (p.required) errors.push(`"${key}" is required`)
      continue
    }
    const ok = p.type === 'integer' ? Number.isInteger(v)
      : p.type === 'number' ? typeof v === 'number' && Number.isFinite(v)
        : p.type === 'array' ? Array.isArray(v) && (!p.items?.type || v.every((x) => typeof x === p.items.type))
          : typeof v === p.type
    if (!ok) errors.push(`"${key}" must be ${p.type}`)
    else if (p.enum && !p.enum.includes(v)) errors.push(`"${key}" must be one of: ${p.enum.join(', ')}`)
  }
  return errors
}

// Petunjuk untuk klien MCP yang mendukung tool annotations (mis. untuk meminta izin).
const READ_ONLY = new Set(['helium_snapshot', 'helium_read', 'helium_screenshot', 'helium_wait', 'helium_downloads'])
const DESTRUCTIVE = new Set(['helium_evaluate', 'helium_upload', 'helium_tabs', 'helium_dialog'])

/**
 * Minta izin pengguna lewat MCP elicitation (dialog konfirmasi di aplikasi klien).
 * Kalau klien tidak mendukung elicitation: 'client' = andalkan dialog izin tool bawaan klien,
 * 'deny' = tolak.
 */
async function askApproval(server, config, name, args) {
  if (!server.getClientCapabilities()?.elicitation) {
    if (config.approvalFallback === 'deny') {
      return `Tool ${name} requires user approval, but this MCP client cannot ask for it (no elicitation support). `
        + 'Set HELIUM_APPROVAL_FALLBACK=client or remove the tool from HELIUM_REQUIRE_APPROVAL.'
    }
    return null
  }
  const detail = name === 'helium_evaluate' ? clipPreview(args.code) : clipPreview(JSON.stringify(args))
  const res = await server.elicitInput({
    mode: 'form',
    message: `Helium: agen ingin menjalankan ${name}.\n\n${detail}\n\nIzinkan?`,
    requestedSchema: {
      type: 'object',
      properties: { approve: { type: 'boolean', title: 'Izinkan sekali ini', default: true } },
      required: ['approve'],
    },
  })
  if (res.action === 'accept' && res.content?.approve !== false) return null
  return `The user did not approve ${name} (${res.action === 'accept' ? 'declined' : res.action}). Do not retry without asking.`
}

// ---------- server ----------

export function createServer(config) {
  const session = new BrowserSession(config, log)
  const specs = createToolSpecs(session)
  const byName = new Map(specs.map((s) => [s.name, s]))
  const needsApproval = new Set(config.requireApproval ?? [])
  const requiresApproval = (name, args) => needsApproval.has(name)
    && (name !== 'helium_tabs' || args?.action === 'close')

  const server = new Server(
    { name: 'helium-browser', version: pkg.version },
    {
      capabilities: { tools: {} },
      instructions:
        'Browse the web with the user\'s real Helium browser. Start with helium_open, then act on the numbered '
        + '[ref] elements with helium_click / helium_type. Refs change after every snapshot. '
        + 'If a snapshot reports a dialog, answer it with helium_dialog. Upload files with helium_upload, '
        + 'check downloads with helium_downloads. '
        + (config.vision ? 'You can SEE pages: helium_screenshot returns an image with numbered [ref] boxes; for canvas/WebGL/animated '
          + 'content without refs use helium_mouse with coordinates from the latest screenshot. ' : '')
        + 'Ask the user before payments, sending messages, posting, or deleting anything.',
    },
  )

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: specs.map((s) => ({
      name: s.name,
      description: s.description,
      inputSchema: toJsonSchema(s.parameters),
      annotations: READ_ONLY.has(s.name)
        ? { readOnlyHint: true, openWorldHint: true }
        : { readOnlyHint: false, destructiveHint: DESTRUCTIVE.has(s.name), openWorldHint: true },
    })),
  }))

  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const spec = byName.get(req.params.name)
    if (!spec) return { isError: true, content: [{ type: 'text', text: `Unknown tool ${req.params.name}` }] }
    const args = req.params.arguments ?? {}
    const errors = validateArgs(spec.parameters, args)
    if (errors.length) return { isError: true, content: [{ type: 'text', text: `Invalid arguments: ${errors.join('; ')}` }] }
    try {
      if (requiresApproval(spec.name, args)) {
        const denied = await askApproval(server, config, spec.name, args)
        if (denied) return { isError: true, content: [{ type: 'text', text: denied }] }
      }
      const value = await spec.execute(args)
      const content = spec.output.render(args, value)
      // MCP bisa mengirim gambar langsung ke model: screenshot selalu, hasil aksi visual di mode vision
      if (value.image && (spec.name === 'helium_screenshot' || config.vision)) {
        content.push({ type: 'image', mimeType: value.image.mediaType, data: value.image.data })
      }
      return { content }
    } catch (err) {
      return { isError: true, content: [{ type: 'text', text: err?.message ?? String(err) }] }
    }
  })

  return { server, session }
}

// ---------- main ----------

// dijalankan langsung (node mcp-server.js / bin helium-mcp lewat symlink), bukan di-import oleh tes
const isMain = (() => {
  try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)) } catch { return false }
})()
if (isMain) {
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    process.stderr.write(`helium-mcp ${pkg.version} — MCP server (stdio) for Chromium browsers (Helium/Chrome/Edge/Brave).\n`
      + 'Env: HELIUM_CDP_URL, HELIUM_BROWSER_TYPE, HELIUM_BROWSER_PATH, HELIUM_PATH (deprecated), HELIUM_PROFILE,\n'
      + '     HELIUM_EXTRA_ARGS, HELIUM_BLOCKED_DOMAINS,\n'
      + '     HELIUM_AUTO_LAUNCH, HELIUM_AUTO_SNAPSHOT, HELIUM_MAX_TEXT_CHARS, HELIUM_CONFIG=/path/config.json,\n'
      + '     HELIUM_WORK_DIR, HELIUM_UPLOAD_DIRS, HELIUM_DOWNLOAD_DIR, HELIUM_DIALOG_POLICY (ask|accept|dismiss),\n'
      + '     HELIUM_ALLOW_EVALUATE, HELIUM_REQUIRE_APPROVAL, HELIUM_APPROVAL_FALLBACK (client|deny),\n'
      + '     HELIUM_ALLOW_CLOSE_USER_TABS, HELIUM_ALLOW_REMOTE_CDP, HELIUM_KEEP_ACTIVE, HELIUM_ACTION_TIMEOUT_MS,\n'
      + '     HELIUM_VISION, HELIUM_VISION_MAX_WIDTH, HELIUM_VISION_QUALITY, HELIUM_VISION_MARKS, HELIUM_MOUSE_WAIT_MS\n')
    process.exit(0)
  }
  const config = loadConfig()
  const { server, session } = createServer(config)
  const shutdown = async () => { await session.close(); process.exit(0) } // Helium tetap terbuka
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
  process.stdin.on('close', shutdown)
  await server.connect(new StdioServerTransport())
  log(`ready (cdp ${config.cdpUrl}, ${createToolSpecs(session).length} tools)`)
}
