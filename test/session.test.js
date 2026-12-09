// Tes end-to-end memakai Chromium sebagai pengganti Helium (Helium juga Chromium,
// protokolnya sama). Set HELIUM_TEST_BIN untuk menunjuk ke Helium/Chromium asli.
import { after, before, test as nodeTest } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execSync } from 'node:child_process'
import { chromium } from 'playwright-core'
import { HeliumSession } from '../lib/session.js'
import { probeCdp } from '../lib/locate.js'
import { browserExecutableAvailable, freePort, killBrowserOnPort, killBrowserProcess } from './helpers.js'

const BIN = process.env.HELIUM_TEST_BIN || chromium.executablePath()
const browserTest = (name, fn) => nodeTest(name, async (t) => {
  if (!browserExecutableAvailable(BIN)) {
    t.skip('Chromium executable is not installed; set HELIUM_TEST_BIN to run browser tests')
    return
  }
  return fn(t)
})
let PORT
let CDP

const FRAME_HTML = `<!doctype html><title>frame</title><button onclick="this.textContent='frame ok'">Frame Button</button>`
const PAGE_HTML = (framePort) => `<!doctype html><html><head><title>Toko Uji</title></head><body>
<main>
  <h1>Selamat datang di Toko Uji</h1>
  <p>Ini halaman uji untuk plugin Helium.</p>
  <form onsubmit="event.preventDefault(); document.getElementById('out').textContent='Hasil: '+this.q.value">
    <input name="q" placeholder="Cari produk" aria-label="Cari produk">
    <button type="submit">Cari</button>
  </form>
  <p id="out">Belum ada pencarian</p>
  <label for="pw">Kata sandi</label><input id="pw" type="password" value="rahasia123">
  <select id="kota" aria-label="Kota"><option>Jakarta</option><option>Blitar</option></select>
  <a href="/detail" target="_blank">Buka detail</a>
  <div id="host"></div>
  <iframe src="http://127.0.0.1:${framePort}/frame" width="300" height="80"></iframe>
  <button id="late" onclick="setTimeout(()=>{document.getElementById('out').textContent='Selesai dimuat'},800)">Muat lambat</button>
  <div style="height:3000px"></div>
  <button>Tombol paling bawah</button>
</main>
<script>
  const root = document.getElementById('host').attachShadow({mode:'open'});
  root.innerHTML = '<button onclick="this.textContent=\\'shadow ok\\'">Shadow Button</button>';
</script>
</body></html>`

let servers = []
let base = ''
let session
let profile

function serve(handler) {
  return new Promise((resolve) => {
    const s = createServer(handler).listen(0, '127.0.0.1', () => { servers.push(s); resolve(s.address().port) })
  })
}

before(async () => {
  const framePort = await serve((req, res) => { res.setHeader('content-type', 'text/html'); res.end(FRAME_HTML) })
  const port = await serve((req, res) => {
    res.setHeader('content-type', 'text/html')
    if (req.url === '/detail') return res.end('<!doctype html><title>Detail Produk</title><h1>Detail produk keyboard</h1>')
    res.end(PAGE_HTML(framePort))
  })
  base = `http://127.0.0.1:${port}`
  profile = mkdtempSync(join(tmpdir(), 'helium-test-'))
  PORT = await freePort()
  CDP = `http://127.0.0.1:${PORT}`
  session = new HeliumSession({
    cdpUrl: CDP,
    heliumPath: BIN,
    userDataDir: profile,
    extraArgs: ['--headless=new', '--no-sandbox', '--window-size=1280,800'],
    blockedDomains: ['bank.example'],
    workDir: join(profile, 'work'),
  })
})

after(async () => {
  await session?.close()
  killBrowserProcess(session?.launchedPid)
  if (!session?.launchedPid) try { killBrowserOnPort(PORT) } catch {}
  for (const s of servers) s.close()
  await new Promise((r) => setTimeout(r, 500))
  try { if (profile && existsSync(profile)) rmSync(profile, { recursive: true, force: true, maxRetries: 3 }) } catch {}
})

const refOf = (text, label) => {
  const line = text.split('\n').find((l) => l.includes(label))
  assert.ok(line, `element "${label}" not in snapshot:\n${text}`)
  return Number(line.match(/^\[(\d+)\]/)[1])
}

browserTest('auto-launch browser and open a page', async () => {
  const r = await session.open({ url: base })
  assert.match(r.text, /Toko Uji/)
  assert.match(r.text, /input:text "Cari produk"/)
  assert.match(r.text, /Selamat datang/)
  assert.ok(await probeCdp(CDP), 'CDP should be reachable')
})

browserTest('passwords are masked', async () => {
  const r = await session.snapshot({})
  assert.match(r.text, /input:password "Kata sandi" value="••••"/)
  assert.doesNotMatch(r.text, /rahasia123/)
})

browserTest('type + submit', async () => {
  const s = await session.snapshot({ includeText: false })
  const r = await session.type({ ref: refOf(s.text, '"Cari produk"'), text: 'keyboard mekanikal', submit: true })
  const read = await session.read({})
  assert.match(read.text, /Hasil: keyboard mekanikal/)
  assert.match(r.text, /Typed into/)
})

browserTest('select option by label', async () => {
  const s = await session.snapshot({ includeText: false })
  await session.type({ ref: refOf(s.text, 'select "Kota"'), text: 'Blitar' })
  const s2 = await session.snapshot({ includeText: false })
  assert.match(s2.text, /select "Kota" value="Blitar"/)
})

browserTest('click inside open shadow DOM', async () => {
  const s = await session.snapshot({ includeText: false })
  await session.click({ ref: refOf(s.text, '"Shadow Button"') })
  const s2 = await session.snapshot({ includeText: false })
  assert.match(s2.text, /"shadow ok"/)
})

browserTest('click inside a cross-origin iframe', async () => {
  const s = await session.snapshot({ includeText: false })
  assert.match(s.text, /--- iframe http:\/\/127\.0\.0\.1:\d+\/frame/)
  await session.click({ ref: refOf(s.text, '"Frame Button"') })
  const s2 = await session.snapshot({ includeText: false })
  assert.match(s2.text, /"frame ok"/)
})

browserTest('offscreen elements are flagged and clickable; scroll works', async () => {
  const s = await session.snapshot({ includeText: false })
  assert.match(s.text, /"Tombol paling bawah" \(offscreen\)/)
  const r = await session.scroll({ direction: 'bottom' })
  assert.match(r.text, /Scroll: [1-9]\d*\/\d+px/)
  assert.match(r.text, /"Tombol paling bawah"(?! \(offscreen\))/)
  await session.scroll({ direction: 'top' })
})

browserTest('wait for text', async () => {
  await session.click({ text: 'Muat lambat' })
  const r = await session.wait({ text: 'Selesai dimuat', seconds: 5 })
  assert.match(r.text, /now visible/)
})

browserTest('target=_blank link switches control to the new tab', async () => {
  const s = await session.snapshot({ includeText: false })
  const r = await session.click({ ref: refOf(s.text, '"Buka detail"') })
  assert.match(r.text, /opened new tab/)
  assert.match(r.text, /Detail Produk/)
  const tabs = await session.tabs({ action: 'list' })
  assert.match(tabs.text, /\[active, agent\] Detail Produk/)
})

browserTest('user tabs are protected from closing', async () => {
  // simulasikan tab milik pengguna: dibuka langsung lewat CDP, bukan oleh agen
  const raw = await chromium.connectOverCDP(CDP)
  const userPage = await raw.contexts()[0].newPage()
  await userPage.goto(`${base}/detail`)
  const list = await session.tabs({ action: 'list' })
  const userLine = list.text.split('\n').find((l) => l.includes('[user]') && l.includes('/detail'))
  assert.ok(userLine, list.text)
  const id = Number(userLine.match(/^#(\d+)/)[1])
  await assert.rejects(session.tabs({ action: 'close', tabId: id }), /belongs to the user/)
  const sw = await session.tabs({ action: 'switch', tabId: id })
  assert.match(sw.text, /\(user tab\)/)
  await userPage.close()
  await raw.close()
})

browserTest('blocked domains and bad schemes are refused', async () => {
  await assert.rejects(session.open({ url: 'https://login.bank.example/' }), /blocked/)
  await assert.rejects(session.open({ url: 'javascript:alert(1)' }), /Unsupported URL scheme/)
})

browserTest('history back + screenshot', async () => {
  await session.open({ url: base, newTab: true })
  await session.open({ url: `${base}/detail` })
  const back = await session.history({ action: 'back' })
  assert.match(back.text, /Toko Uji/)
  const shot = await session.screenshot({})
  assert.ok(existsSync(shot.path))
})

browserTest('stale refs give a helpful error', async () => {
  await assert.rejects(session.click({ ref: 9999 }), /helium_snapshot/)
})

browserTest('closing the session leaves the browser running', async () => {
  await session.close()
  assert.ok(await probeCdp(CDP), 'browser must survive plugin unload')
  const r = await session.snapshot({}) // tersambung ulang otomatis
  assert.match(r.text, /Tab #/)
})
