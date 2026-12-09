// Tes mode visual: screenshot diperkecil + kotak [ref], helium_mouse di koordinat gambar, lampiran gambar DSH.
import { after, before, test as nodeTest } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execSync } from 'node:child_process'
import { chromium } from 'playwright-core'
import { HeliumSession } from '../lib/session.js'
import { createToolSpecs } from '../lib/tools.js'
import { browserExecutableAvailable, freePort, killBrowserOnPort, killBrowserProcess } from './helpers.js'
import { attachImage } from '../index.js'

const BIN = process.env.HELIUM_TEST_BIN || chromium.executablePath()
const browserTest = (name, fn) => nodeTest(name, async (t) => {
  if (!browserExecutableAvailable(BIN)) {
    t.skip('Chromium executable is not installed; set HELIUM_TEST_BIN to run browser tests')
    return
  }
  return fn(t)
})
let PORT

// canvas 800×500 di posisi (100,150) CSS px; mencatat semua input mouse/keyboard
const PAGE = `<!doctype html><title>Kanvas</title><style>body{margin:0;background:#111}canvas{position:absolute;left:100px;top:150px;background:#223}</style>
<button style="position:absolute;left:10px;top:10px">Tombol HTML</button>
<canvas id="c" width="800" height="500" tabindex="0"></canvas>
<pre id="log" style="position:absolute;left:10px;top:700px;color:#fff"></pre>
<div style="height:3000px"></div>
<script>
  const c = document.getElementById('c'), g = c.getContext('2d'), L = []
  const log = (m) => { L.push(m); document.getElementById('log').textContent = L.join('\\n') }
  c.addEventListener('click', (e) => { log('click ' + e.offsetX + ',' + e.offsetY); g.fillStyle = '#f0f'; g.fillRect(e.offsetX - 5, e.offsetY - 5, 10, 10); c.focus() })
  c.addEventListener('contextmenu', (e) => { e.preventDefault(); log('right ' + e.offsetX + ',' + e.offsetY) })
  c.addEventListener('dblclick', (e) => log('dbl ' + e.offsetX + ',' + e.offsetY))
  let down = null
  c.addEventListener('mousedown', (e) => { down = [e.offsetX, e.offsetY] })
  c.addEventListener('mouseup', (e) => { if (down && (Math.abs(e.offsetX - down[0]) > 20)) log('drag ' + down + ' -> ' + e.offsetX + ',' + e.offsetY); down = null })
  c.addEventListener('wheel', (e) => { e.preventDefault(); log('wheel ' + Math.round(e.deltaY)) }, { passive: false })
  c.addEventListener('keydown', (e) => { if (e.key.length === 1) log('key ' + e.key) })
</script>`

let http, base, profile, session

before(async () => {
  http = createServer((req, res) => {
    res.setHeader('content-type', 'text/html')
    if (req.url === '/halves') {
      return res.end('<!doctype html><title>Halves</title><body style="margin:0"><div style="position:fixed;inset:0 50% 0 0;background:#f00"></div>'
        + '<div style="position:fixed;inset:0 0 0 50%;background:#00f"></div><div style="height:3000px"></div></body>')
    }
    res.end(PAGE)
  })
  await new Promise((r) => http.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${http.address().port}`
  profile = mkdtempSync(join(tmpdir(), 'helium-vision-'))
  PORT = await freePort()
  session = new HeliumSession({
    cdpUrl: `http://127.0.0.1:${PORT}`,
    heliumPath: BIN,
    userDataDir: join(profile, 'browser'),
    extraArgs: ['--headless=new', '--no-sandbox', '--window-size=1600,1000'],
    workDir: join(profile, 'work'),
    vision: true,
    visionMaxWidth: 800, // → skala 0.5: koordinat gambar = CSS px / 2
    mouseWaitMs: 150,
  })
})

after(async () => {
  await session?.close()
  killBrowserProcess(session?.launchedPid)
  if (!session?.launchedPid) try { killBrowserOnPort(PORT) } catch {}
  http?.close()
  await new Promise((r) => setTimeout(r, 500))
  try { rmSync(profile, { recursive: true, force: true, maxRetries: 3 }) } catch {}
})

// titik CSS (relatif halaman) → koordinat di screenshot terakhir
const img = (cssX, cssY) => ({ x: Math.round(cssX / session.view.scale), y: Math.round(cssY / session.view.scale) })
const onCanvas = (cx, cy) => img(100 + cx, 150 + cy)
const logText = () => session.active.evaluate(() => document.getElementById('log').textContent)
const near = (actual, expected, label) => {
  const [ax, ay] = actual.split(',').map(Number)
  assert.ok(Math.abs(ax - expected[0]) <= 2 && Math.abs(ay - expected[1]) <= 2, `${label}: got ${actual}, expected ≈${expected}`)
}

nodeTest('vision tools are registered only in vision mode', () => {
  assert.ok(createToolSpecs(session).some((s) => s.name === 'helium_mouse'))
  assert.ok(!createToolSpecs(new HeliumSession({})).some((s) => s.name === 'helium_mouse'))
})

browserTest('helium_mouse requires a screenshot first', async () => {
  await session.open({ url: base })
  await assert.rejects(session.mouse({ action: 'click', x: 10, y: 10 }), /helium_screenshot of this tab first/)
})

browserTest('screenshot is scaled to visionMaxWidth, has [ref] boxes, overlay is removed', async () => {
  const r = await session.screenshot({})
  assert.equal(r.image.mediaType, 'image/jpeg')
  assert.equal(r.image.width, 800)
  const buf = Buffer.from(r.image.data, 'base64')
  assert.equal(buf[0], 0xff); assert.equal(buf[1], 0xd8) // JPEG
  assert.ok(r.image.marked >= 2, `marked ${r.image.marked}`) // tombol + canvas (tabindex)
  assert.match(r.text, /Screenshot 800×\d+ px, \d+ numbered boxes/)
  assert.ok(existsSync(r.path))
  assert.equal(await session.active.evaluate(() => !!document.getElementById('__dsh_overlay')), false)
  const g = await session.screenshot({ grid: true, marks: false })
  assert.equal(g.image.marked, 0)
})

browserTest('stale visual coordinates are rejected after layout changes and full-page capture', async () => {
  await session.screenshot({})
  await session.active.evaluate(() => { document.body.style.paddingTop = '12px' })
  await assert.rejects(
    session.mouse({ action: 'click', ...onCanvas(400, 250) }),
    /page changed after the latest screenshot/,
  )
  await session.screenshot({ fullPage: true })
  await assert.rejects(session.mouse({ action: 'click', x: 10, y: 10 }), /helium_screenshot of this tab first/)
})

browserTest('click at image coordinates lands on the right canvas pixel', async () => {
  await session.screenshot({})
  const p = onCanvas(400, 250)
  const r = await session.mouse({ action: 'click', ...p })
  assert.match(r.text, new RegExp(`click at \\(${p.x},${p.y}\\)`))
  assert.ok(r.image, 'mouse returns a fresh screenshot')
  near((await logText()).match(/click (\S+)/)[1], [400, 250], 'click')
})

browserTest('right click, double click, drag and scroll', async () => {
  await session.screenshot({})
  await session.mouse({ action: 'right_click', ...onCanvas(100, 50) })
  near((await logText()).match(/right (\S+)/)[1], [100, 50], 'right')
  await session.mouse({ action: 'double_click', ...onCanvas(500, 350) })
  near((await logText()).match(/dbl (\S+)/)[1], [500, 350], 'dbl')
  const a = onCanvas(200, 200), b = onCanvas(600, 400)
  await session.mouse({ action: 'drag', x: a.x, y: a.y, toX: b.x, toY: b.y })
  const d = (await logText()).match(/drag (\S+) -> (\S+)/)
  near(d[1], [200, 200], 'drag start'); near(d[2], [600, 400], 'drag end')
  await session.mouse({ action: 'scroll', ...onCanvas(300, 200), deltaY: 300 })
  const wheel = Number((await logText()).match(/wheel (\d+)/)[1])
  assert.ok(Math.abs(wheel - 300 * session.view.scale) <= 2, `wheel ${wheel}`)
})

browserTest('type without ref goes to the focused canvas; press returns a screenshot in visual mode', async () => {
  await session.screenshot({})
  await session.mouse({ action: 'click', ...onCanvas(400, 250) })
  const t = await session.type({ text: 'hai' })
  assert.match(t.text, /focused element/)
  assert.ok(t.image)
  assert.match(await logText(), /key h\nkey a\nkey i/)
  const p = await session.press({ key: 'x' })
  assert.ok(p.image)
})

browserTest('out-of-bounds coordinates are rejected', async () => {
  await session.screenshot({})
  await assert.rejects(session.mouse({ action: 'click', x: 900, y: 10 }), /outside the 800×/)
})

browserTest('DSH: screenshot is stored as an attachment and coordinates follow DSH downscaling', async () => {
  const value = await session.screenshot({})
  const half = { w: Math.round(value.image.width / 2), h: Math.round(value.image.height / 2) }
  const saved = []
  const ctx = (seesImages) => ({
    get: (name) => name === 'attachments'
      ? { saveImages: async (imgs) => { saved.push(imgs[0]); return [{ attachmentId: 'a1', mediaType: 'image/jpeg', width: half.w, height: half.h, bytes: 1 }] } }
      : name === 'llm' ? { resolveModelInfo: async () => ({ inputModalities: seesImages ? ['text', 'image'] : ['text'] }) } : undefined,
  })
  const exec = { agent: { options: { provider: 'p', model: 'm' }, session: {} }, signal: AbortSignal.timeout(5000) }
  const out = await attachImage(ctx(true), session, value, exec)
  assert.equal(out.attachment.attachmentId, 'a1')
  assert.equal(out.image, undefined, 'base64 is not kept in the tool value')
  assert.ok(saved[0].data instanceof Uint8Array)
  assert.match(out.text, new RegExp(`Screenshot ${half.w}×${half.h} px`))
  // DSH memperkecil gambar jadi setengahnya → koordinat model ikut setengah, plugin harus tetap kena titik yang sama
  assert.equal(session.view.width, half.w)
  await session.mouse({ action: 'click', ...onCanvas(400, 250) })
  const logs = (await logText()).match(/click (\S+)/g)
  near(logs.at(-1).split(' ')[1], [400, 250], 'click after DSH downscale')
  // model teks saja → gambar tidak dilampirkan
  const v2 = await session.screenshot({})
  const out2 = await attachImage(ctx(false), session, v2, exec)
  assert.equal(out2.attachment, undefined)
  assert.match(out2.text, /cannot read images/)
})

browserTest('screenshot pixels are correct after downscaling (no duplicated/garbled image)', async () => {
  await session.open({ url: `${base}/halves`, newTab: true })
  const r = await session.screenshot({ marks: false })
  assert.equal(r.image.width, 800)
  // decode di browser, baca piksel di 1/4 dan 3/4 lebar
  const px = await session.active.evaluate(async ({ b64 }) => {
    const bin = atob(b64); const a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i)
    const bmp = await createImageBitmap(new Blob([a], { type: 'image/jpeg' }))
    const c = new OffscreenCanvas(bmp.width, bmp.height); const g = c.getContext('2d'); g.drawImage(bmp, 0, 0)
    const at = (x, y) => [...g.getImageData(Math.round(x), Math.round(y), 1, 1).data.slice(0, 3)]
    return { w: bmp.width, left: at(bmp.width * 0.25, bmp.height / 2), right: at(bmp.width * 0.75, bmp.height / 2), farRight: at(bmp.width * 0.97, bmp.height / 2) }
  }, { b64: r.image.data })
  assert.equal(px.w, 800)
  assert.ok(px.left[0] > 200 && px.left[2] < 60, `left should be red: ${px.left}`)
  assert.ok(px.right[2] > 200 && px.right[0] < 60, `right should be blue: ${px.right}`)
  assert.ok(px.farRight[2] > 200 && px.farRight[0] < 60, `far right should be blue: ${px.farRight}`)
})
