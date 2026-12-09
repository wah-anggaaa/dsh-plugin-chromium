import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { approvalPrompt, apply, attachImage } from '../index.js'
import { Config } from '../lib/config.js'
import { BrowserSession } from '../lib/session.js'
import { browserCandidates, validateExtraArgs } from '../lib/locate.js'
import { loadConfig } from '../mcp-server.js'

test('blockedDomains normalizes case, subdomains, trailing dots, and IDN', () => {
  const session = new BrowserSession({ blockedDomains: ['bank.example'] })
  assert.throws(() => session.checkUrl('https://BANK.EXAMPLE./'), /blocked/)
  assert.throws(() => session.checkUrl('https://login.bank.example/'), /blocked/)
  assert.throws(() => new BrowserSession({ blockedDomains: ['büro.example'] }).checkUrl('https://xn--bro-hoa.example/'), /blocked/)
  assert.doesNotThrow(() => session.checkUrl('https://bank.example.test/'))
})

test('navigation route blocks redirects and link navigations before they load', async () => {
  const session = new BrowserSession({ blockedDomains: ['bank.example'] })
  const page = {}
  let action = ''
  const blocked = {
    request: () => ({ isNavigationRequest: () => true, url: () => 'https://login.bank.example./', frame: () => ({ page: () => page }) }),
    abort: async (reason) => { action = `abort:${reason}` },
    continue: async () => { action = 'continue' },
  }
  await session.navigationRoute(blocked)
  assert.equal(action, 'abort:blockedbyclient')
  const allowed = {
    request: () => ({ isNavigationRequest: () => true, url: () => 'https://shop.example/', frame: () => ({ page: () => page }) }),
    abort: async () => { action = 'abort' },
    continue: async () => { action = 'continue' },
  }
  await session.navigationRoute(allowed)
  assert.equal(action, 'continue')
})

test('extraArgs cannot override CDP security flags', () => {
  assert.doesNotThrow(() => validateExtraArgs(['--headless=new', '--window-size=1200,800']))
  for (const arg of ['--remote-debugging-address=0.0.0.0', '--remote-debugging-port=9333', '--user-data-dir=/tmp/other', ' --REMOTE-DEBUGGING-PORT']) {
    assert.throws(() => validateExtraArgs([arg]), /security-sensitive browser flags/)
  }
})

test('MCP boolean environment values are strict', () => {
  assert.equal(loadConfig({ HELIUM_ALLOW_EVALUATE: 'false' }).allowEvaluate, false)
  assert.equal(loadConfig({ HELIUM_ALLOW_EVALUATE: 'ON' }).allowEvaluate, true)
  assert.throws(() => loadConfig({ HELIUM_ALLOW_EVALUATE: 'maybe' }), /Invalid boolean value/)
  assert.equal(loadConfig({ HELIUM_VISION_QUALITY: '70', HELIUM_MOUSE_WAIT_MS: '250' }).visionQuality, 70)
  assert.equal(loadConfig({ HELIUM_VISION_QUALITY: '70', HELIUM_MOUSE_WAIT_MS: '250' }).mouseWaitMs, 250)
})

test('approval previews explicitly mark omitted content', () => {
  const code = 'x'.repeat(500)
  const prompt = approvalPrompt('helium_evaluate', { code })
  assert.match(prompt.reason, /truncated/)
  assert.match(prompt.displayReason.en, /characters omitted/)
})

test('browser candidate lookup uses canonical names on macOS and Linux PATH', () => {
  const mac = browserCandidates('chrome', 'darwin', { HOME: '/Users/tester', PATH: '' })
  assert.equal(mac[1], '/Users/tester/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
  const linux = browserCandidates('edge', 'linux', { HOME: '/home/tester', PATH: '/opt/bin' })
  assert.equal(linux[0], '/opt/bin/microsoft-edge')
  const windows = browserCandidates('edge', 'win32', {
    USERPROFILE: 'C:\\Users\\tester',
    LOCALAPPDATA: 'C:\\Users\\tester\\AppData\\Local',
    PATH: 'D:\\Apps',
  })
  assert.ok(windows.includes('D:\\Apps\\msedge.exe'))
  assert.ok(!windows.includes('D:\\Apps\\edge.exe'))
})

test('agent tab ownership marker survives a reconnect wrapper', async () => {
  const page = { name: '' }
  page.evaluate = async (_fn, marker) => {
    if (!page.name) page.name = marker
    return page.name === marker
  }
  const first = new BrowserSession()
  await first.markOwnedPage(page)
  assert.equal(first.owned.has(page), true)
  const reconnected = new BrowserSession()
  await reconnected.restoreOwnership(page)
  assert.equal(reconnected.owned.has(page), true)
})

test('download filenames remain inside the configured download directory', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-download-unit-'))
  try {
    const session = new BrowserSession({ downloadDir: join(root, 'downloads') })
    let savedPath = ''
    await session.onDownload({
      suggestedFilename: () => '../report.csv',
      url: () => 'https://example.test/report',
      saveAs: async (path) => { savedPath = path; writeFileSync(path, 'ok') },
    })
    assert.ok(savedPath.startsWith(join(root, 'downloads') + sep))
    assert.equal(session.downloads[0].status, 'completed')
    assert.equal(session.downloads[0].file, '.._report.csv')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('DSH attachment handling supports vision and non-vision profiles', async () => {
  const image = {
    data: Buffer.from('jpeg-data').toString('base64'),
    mediaType: 'image/jpeg',
    width: 800,
    height: 400,
    mapped: true,
  }
  const ref = { id: 'attachment-1', width: 400, height: 200 }
  const saved = []
  let resizedTo = 0
  const ctx = { get: (name) => name === 'attachments' ? {
    saveImages: async (items) => { saved.push(items); return [ref] },
  } : undefined }
  const session = { config: { vision: true }, setImageWidth: (width) => { resizedTo = width } }
  const attached = await attachImage(ctx, session, { text: 'Screenshot 800×400 px', image }, {})
  assert.equal(attached.attachment, ref)
  assert.equal(attached.image, undefined)
  assert.equal(resizedTo, 400)
  assert.match(attached.text, /400×200 px/)
  assert.equal(saved[0][0].mediaType, 'image/jpeg')
  assert.deepEqual([...saved[0][0].data], [...Buffer.from('jpeg-data')])

  const plain = await attachImage({}, { config: { vision: false } }, { text: 'plain', image }, {})
  assert.deepEqual(plain, { text: 'plain' })
})

test('DSH plugin registers tools, approval hook, and lifecycle cleanup', async () => {
  const registered = []
  const hooks = new Map()
  let cleanup
  const ctx = {
    logger: () => ({ info() {} }),
    tools: { register(tool) { registered.push(tool) } },
    on(name, handler) { hooks.set(name, handler) },
    effect(factory) { cleanup = factory() },
  }
  apply(ctx, Config({ autoLaunch: false }))
  assert.ok(registered.some((tool) => tool.name === 'helium_open'))
  assert.ok(registered.some((tool) => tool.name === 'helium_evaluate'))
  assert.ok(hooks.has('tools/pre-execute'))
  const approval = hooks.get('tools/pre-execute')(
    { name: 'helium_evaluate', arguments: { code: 'document.title' } },
    () => ({ kind: 'next' }),
  )
  assert.equal(approval.kind, 'ask')
  assert.equal(hooks.get('tools/pre-execute')(
    { name: 'helium_tabs', arguments: { action: 'list' } },
    () => ({ kind: 'next' }),
  ).kind, 'next')
  assert.equal(hooks.get('tools/pre-execute')(
    { name: 'helium_tabs', arguments: { action: 'close', tabId: 3 } },
    () => ({ kind: 'next' }),
  ).kind, 'ask')
  assert.equal(typeof cleanup, 'function')
  await cleanup()
})
