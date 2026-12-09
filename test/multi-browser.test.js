// Tes fitur multi-browser (Helium / Chrome / Edge / Brave).
//
// Semua browser yang didukung berbasis Chromium dan memakai Chrome DevTools Protocol (CDP),
// jadi satu core bisa dipakai untuk semuanya. Browser asli (Helium/Chrome/Edge/Brave) yang
// terpasang di mesin ikut diuji kalau ada; kalau tidak, tes dilewati.
//
// Set HELIUM_TEST_BIN untuk menunjuk executable browser uji tertentu.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execSync } from 'node:child_process'
import { chromium } from 'playwright-core'
import { BrowserSession, HeliumSession } from '../lib/session.js'
import { Config } from '../lib/config.js'
import {
  BROWSER_TYPES, browserCandidates, defaultUserDataDir,
  findBrowser, findHelium, isLoopback, launchBrowser, launchHelium, probeCdp,
} from '../lib/locate.js'
import { browserExecutableAvailable, freePort, killBrowserOnPort, killBrowserProcess, testInstalledBrowsers } from './helpers.js'

const BIN = process.env.HELIUM_TEST_BIN || chromium.executablePath()
let PORT
let CDP

let profile
let explicitBin
const launchedPids = []

before(async () => {
  profile = mkdtempSync(join(tmpdir(), 'helium-multi-browser-'))
  explicitBin = join(profile, process.platform === 'win32' ? 'browser.exe' : 'browser')
  writeFileSync(explicitBin, process.platform === 'win32' ? '' : '#!/bin/sh\n')
  if (process.platform !== 'win32') chmodSync(explicitBin, 0o755)
  PORT = await freePort()
  CDP = `http://127.0.0.1:${PORT}`
})

after(async () => {
  // hanya matikan browser yang diluncurkan test, jangan sentuh browser milik pengguna
  for (const pid of launchedPids) killBrowserProcess(pid)
  if (!launchedPids.length) killBrowserOnPort(PORT)
  try { if (profile && existsSync(profile)) rmSync(profile, { recursive: true, force: true, maxRetries: 3 }) } catch {}
})

// ---------- kompatibilitas ke belakang ----------

test('BrowserSession and HeliumSession are the same class (alias)', () => {
  assert.strictEqual(BrowserSession, HeliumSession)
})

test('heliumPath is mapped to browserPath (backward-compat)', () => {
  const s = new BrowserSession({ heliumPath: '/x/helium.exe' })
  assert.strictEqual(s.config.browserPath, '/x/helium.exe')
  assert.strictEqual(s.config.browserType, 'helium')
})

test('explicit browserPath wins over legacy heliumPath', () => {
  const s = new BrowserSession({ browserPath: '/x/chrome.exe', heliumPath: '/x/helium.exe' })
  assert.strictEqual(s.config.browserPath, '/x/chrome.exe')
})

test('legacy helpers findHelium/launchHelium still exist', () => {
  assert.strictEqual(typeof findHelium, 'function')
  assert.strictEqual(typeof launchHelium, 'function')
})

// ---------- validasi browserType ----------

test('browserType accepts helium/chrome/edge/brave', () => {
  for (const t of BROWSER_TYPES) {
    const s = new BrowserSession({ browserType: t })
    assert.strictEqual(s.config.browserType, t)
  }
})

test('BrowserSession rejects a non-Chromium browserType (firefox) with a clear message', () => {
  assert.throws(() => new BrowserSession({ browserType: 'firefox' }), /Unsupported browserType.*firefox/s)
  assert.throws(() => new BrowserSession({ browserType: 'safari' }), /Unsupported browserType/)
})

test('Config accepts browserType and browserPath', () => {
  const c = Config({ browserType: 'chrome', browserPath: '/usr/bin/google-chrome' })
  assert.strictEqual(c.browserType, 'chrome')
  assert.strictEqual(c.browserPath, '/usr/bin/google-chrome')
})

test('Config rejects invalid browserType', () => {
  assert.throws(() => Config({ browserType: 'firefox' }), /browserType/)
})

test('Config defaults keep Helium working out of the box', () => {
  const c = Config({})
  assert.strictEqual(c.browserType, 'helium')
  assert.strictEqual(c.browserPath, '')
  assert.strictEqual(c.heliumPath, '')
})

// ---------- deteksi & lokasi executable ----------

test('defaultUserDataDir is distinct per browser type', () => {
  const dirs = Object.fromEntries(BROWSER_TYPES.map((t) => [t, defaultUserDataDir(t)]))
  assert.ok(dirs.helium.includes('.dsh-helium-profile'))
  assert.ok(dirs.chrome.includes('.dsh-chrome-profile'))
  assert.ok(dirs.edge.includes('.dsh-edge-profile'))
  assert.ok(dirs.brave.includes('.dsh-brave-profile'))
  const values = Object.values(dirs)
  assert.strictEqual(new Set(values).size, values.length, 'setiap browser punya profil terpisah')
})

test('browserCandidates returns candidates for every browser type', () => {
  for (const t of BROWSER_TYPES) {
    const cands = browserCandidates(t)
    assert.ok(Array.isArray(cands) && cands.length > 0, `${t} harus punya kandidat path`)
    assert.ok(cands.every((p) => typeof p === 'string' && p.length > 0))
  }
})

test('browserCandidates differs between browser types', () => {
  const helium = browserCandidates('helium').join('|')
  const chrome = browserCandidates('chrome').join('|')
  const edge = browserCandidates('edge').join('|')
  const brave = browserCandidates('brave').join('|')
  assert.notStrictEqual(helium, chrome)
  assert.notStrictEqual(chrome, edge)
  assert.notStrictEqual(edge, brave)
})

test('browserCandidates on macOS checks .app bundle inside ~/Applications', () => {
  const env = { HOME: '/Users/budi', PATH: '/opt/homebrew/bin:/usr/local/bin' }
  const expected = {
    helium: [
      '/Applications/Helium.app/Contents/MacOS/Helium',
      '/Users/budi/Applications/Helium.app/Contents/MacOS/Helium',
    ],
    chrome: [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Users/budi/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    ],
    edge: [
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Users/budi/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    ],
    brave: [
      '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
      '/Users/budi/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    ],
  }
  for (const [type, [sysApp, userApp]] of Object.entries(expected)) {
    const cands = browserCandidates(type, 'darwin', env)
    assert.strictEqual(cands[0], sysApp, `${type}: lokasi /Applications salah`)
    assert.strictEqual(cands[1], userApp, `${type}: lokasi ~/Applications harus di dalam .app/Contents/MacOS`)
    assert.ok(!cands.includes(`/Users/budi/Applications/${sysApp.split('/').pop()}`),
      `${type}: tidak boleh mencari binary lepas langsung di ~/Applications`)
  }
})

test('browserCandidates on Windows searches msedge.exe (and correct exe names) in PATH', () => {
  const env = {
    USERPROFILE: 'C:\\Users\\budi',
    LOCALAPPDATA: 'C:\\Users\\budi\\AppData\\Local',
    PROGRAMFILES: 'C:\\Program Files',
    'PROGRAMFILES(X86)': 'C:\\Program Files (x86)',
    PATH: 'D:\\Apps\\Edge;C:\\Tools\\Bin',
  }
  const edgeCands = browserCandidates('edge', 'win32', env)
  assert.ok(edgeCands.includes('D:\\Apps\\Edge\\msedge.exe'), 'Edge di PATH harus mencari msedge.exe')
  assert.ok(!edgeCands.includes('D:\\Apps\\Edge\\edge.exe'), 'Edge di PATH tidak boleh mencari edge.exe')
  assert.ok(browserCandidates('helium', 'win32', env).includes('C:\\Tools\\Bin\\helium.exe'))
  assert.ok(browserCandidates('chrome', 'win32', env).includes('C:\\Tools\\Bin\\chrome.exe'))
  assert.ok(browserCandidates('brave', 'win32', env).includes('C:\\Tools\\Bin\\brave.exe'))
})

test('findBrowser uses the explicit path when given', () => {
  assert.strictEqual(findBrowser(explicitBin, 'helium'), explicitBin)
  assert.strictEqual(findBrowser(explicitBin, 'chrome'), explicitBin)
})

test('findBrowser reports a missing explicit path clearly', () => {
  assert.throws(() => findBrowser(join(profile, 'tidak-ada.exe'), 'helium'), /Browser not found at path/)
})

test('findHelium (legacy alias) still works', () => {
  assert.strictEqual(findHelium(explicitBin), explicitBin)
})

test('isLoopback accepts localhost endpoints and rejects remote ones', () => {
  assert.ok(isLoopback('http://127.0.0.1:9222'))
  assert.ok(isLoopback('http://localhost:9222'))
  assert.ok(!isLoopback('http://10.0.0.5:9222'))
  assert.ok(!isLoopback('https://example.com:9222'))
})

// ---------- e2e: browser sungguhan yang terpasang ----------

test('every installed Chromium browser can be auto-launched and driven', async (t) => {
  if (!testInstalledBrowsers) {
    t.skip('DSH_TEST_INSTALLED_BROWSERS=0 — browser terpasang tidak diuji di sini')
    return
  }
  const installed = BROWSER_TYPES.filter((type) => browserCandidates(type).some((p) => browserExecutableAvailable(p)))
  if (!installed.length) {
    t.skip('tidak ada browser Chromium nyata yang terpasang (pakai HELIUM_TEST_BIN untuk menguji manual)')
    return
  }
  for (const type of installed) {
    const port = await freePort()
    const cdp = `http://127.0.0.1:${port}`
    const dir = mkdtempSync(join(tmpdir(), `helium-e2e-${type}-`))
    const s = new BrowserSession({
      browserType: type,
      cdpUrl: cdp,
      userDataDir: dir,
      autoLaunch: true,
      extraArgs: ['--headless=new', '--no-sandbox'],
    }, () => {})
    try {
      const r = await s.open({ url: 'https://example.com' })
      assert.match(r.text, /Example Domain/, `${type} gagal membuka halaman`)
      assert.ok(await probeCdp(cdp), `CDP ${type} harus hidup`)
    } finally {
      await s.close()
      if (s.launchedPid) {
        launchedPids.push(s.launchedPid)
        killBrowserProcess(s.launchedPid)
      } else {
        killBrowserOnPort(port)
      }
      try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }) } catch {}
    }
  }
})

// ---------- e2e: Chromium bawaan playwright-core sebagai fallback ----------

test('auto-launch Chromium via BrowserSession (browserType helium, explicit path)', async (t) => {
  if (!browserExecutableAvailable(BIN)) {
    t.skip('Chromium executable is not installed; set HELIUM_TEST_BIN to run browser tests')
    return
  }
  const s = new BrowserSession({
    browserType: 'helium',
    browserPath: BIN,
    cdpUrl: CDP,
    userDataDir: profile,
    extraArgs: ['--headless=new', '--no-sandbox', '--window-size=1280,800'],
    autoLaunch: true,
  }, () => {})
  try {
    const r = await s.open({ url: 'https://example.com' })
    assert.match(r.text, /Example Domain/)
    assert.match(r.text, /\[1\] link "Learn more"/)
    assert.ok(await probeCdp(CDP), 'CDP harus dapat dijangkau')
  } finally {
    await s.close()
    assert.ok(await probeCdp(CDP), 'browser harus tetap hidup setelah session.close()')
  }
})

test('launchBrowser and launchHelium legacy aliases both work', async (t) => {
  if (!browserExecutableAvailable(BIN)) {
    t.skip('Chromium executable is not installed; set HELIUM_TEST_BIN to run browser tests')
    return
  }
  const info = await launchBrowser({
    executable: BIN, cdpUrl: CDP, userDataDir: profile,
    browserType: 'helium',
    extraArgs: ['--headless=new', '--no-sandbox', '--window-size=1280,800'],
    onSpawn: (child) => launchedPids.push(child.pid),
  })
  assert.ok(info && typeof info === 'object', 'launchBrowser harus mengembalikan info CDP')
  await launchHelium({
    executable: BIN,
    cdpUrl: CDP,
    userDataDir: profile,
    extraArgs: ['--headless=new', '--no-sandbox'],
    onSpawn: (child) => launchedPids.push(child.pid),
  })
  assert.ok(await probeCdp(CDP), 'launchHelium legacy harus menyalakan CDP')
})

test('autoLaunch=false refuses to start a browser and gives a helpful error', async () => {
  const s = new BrowserSession({
    browserType: 'helium',
    browserPath: BIN,
    cdpUrl: 'http://127.0.0.1:9999',
    userDataDir: profile,
    autoLaunch: false,
  }, () => {})
  await assert.rejects(s.open({ url: 'https://example.com' }), /not reachable|autoLaunch/)
})
