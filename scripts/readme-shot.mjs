#!/usr/bin/env node
// Menghasilkan gambar untuk README (docs/screenshot-*.png) dari docs/demo-page.html.
// Gambar dibuat memakai kode plugin yang sebenarnya — snapshot + overlay nomor [ref] —
// jadi selalu menggambarkan apa yang dilihat model.
//
//   node scripts/readme-shot.mjs            # pakai Chromium bawaan playwright-core
//   CHROMIUM_PATH=/path/ke/chrome node scripts/readme-shot.mjs   # atau browser sendiri
import { createServer } from 'node:http'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { BrowserSession } from '../lib/session.js'
import { drawOverlay, removeOverlay } from '../lib/snapshot.js'
import { freePort, killBrowserOnPort, killBrowserProcess } from './process-helpers.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const docs = join(root, 'docs')
const PORT = await freePort()

// halaman demo disajikan lewat HTTP lokal: "open" hanya menerima http(s), bukan file://
// (folder yang diizinkan untuk file lokal sengaja dibatasi demi keamanan).
const server = createServer((req, res) => {
  const name = (req.url || '/').split('?')[0].replace(/^\//, '') || 'demo-page.html'
  if (name !== 'demo-page.html') { res.statusCode = 404; return res.end('not found') }
  res.setHeader('content-type', 'text/html; charset=utf-8')
  res.end(readFileSync(join(docs, 'demo-page.html')))
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const demo = `http://127.0.0.1:${server.address().port}/demo-page.html`
const CDP = `http://127.0.0.1:${PORT}`

const executable = process.env.CHROMIUM_PATH || chromium.executablePath()
const profile = mkdtempSync(join(tmpdir(), 'dsh-readme-shot-'))

const session = new BrowserSession({
  browserType: 'chrome',
  browserPath: executable,
  cdpUrl: CDP,
  userDataDir: profile,
  workDir: join(profile, 'work'),
  extraArgs: [
    '--headless=new', '--no-sandbox', '--hide-scrollbars',
    '--force-device-scale-factor=1', '--window-size=1280,800',
  ],
})

try {
  mkdirSync(docs, { recursive: true })
  await session.open({ url: demo })
  await session.snapshot({}) // element mendapat nomor [ref] (atribut data-dsh-ref)
  const page = await session.page()

  const shots = [
    // 1) tampilan teks/nomor: kotak ber-ref seperti pada helium_screenshot (mode default)
    { file: 'screenshot-snapshot.png', grid: false },
    // 2) mode visual dengan grid koordinat (model yang bisa membaca gambar)
    { file: 'screenshot-vision.png', grid: true },
  ]

  for (const { file, grid } of shots) {
    // label grid memakai koordinat gambar: scale 1 karena screenshot diambil tanpa diperkecil
    const marked = await page.evaluate(drawOverlay, { marks: true, grid, scale: 1 })
    const path = join(docs, file)
    await page.screenshot({ path, type: 'png' })
    await page.evaluate(removeOverlay)
    console.log(`${file}: ${marked} elemen bernomor → ${path}`)
  }
} finally {
  await session.close().catch(() => {})
  server.close()
  killBrowserProcess(session.launchedPid)
  if (!session.launchedPid) killBrowserOnPort(PORT)
  await new Promise((r) => setTimeout(r, 400))
  try { rmSync(profile, { recursive: true, force: true, maxRetries: 3 }) } catch { /* Windows kadang mengunci */ }
}
