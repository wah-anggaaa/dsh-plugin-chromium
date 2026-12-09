// Tes fitur "full control": dialog, hover, drag, upload, download, evaluate, flag anti-throttling.
import { after, before, test as nodeTest } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execSync } from 'node:child_process'
import { platform } from 'node:os'
import { chromium } from 'playwright-core'
import { HeliumSession } from '../lib/session.js'
import { createToolSpecs } from '../lib/tools.js'
import { browserExecutableAvailable, freePort, killBrowserOnPort, killBrowserProcess, processCommandLines } from './helpers.js'

const BIN = process.env.HELIUM_TEST_BIN || chromium.executablePath()
const browserTest = (name, fn) => nodeTest(name, async (t) => {
  if (!browserExecutableAvailable(BIN)) {
    t.skip('Chromium executable is not installed; set HELIUM_TEST_BIN to run browser tests')
    return
  }
  return fn(t)
})
let PORT

const PAGE = `<!doctype html><title>Full Control</title><main>
<h1>Uji kendali penuh</h1>
<p id="out">-</p>
<button onclick="document.getElementById('out').textContent = confirm('Hapus item ini?') ? 'dihapus' : 'batal'">Hapus</button>
<button onclick="document.getElementById('out').textContent = 'Halo ' + prompt('Siapa nama kamu?', 'anon')">Sapa</button>
<button onclick="alert('Tersimpan!'); document.getElementById('out').textContent='alert selesai'">Simpan</button>
<nav id="menu" onmouseenter="document.getElementById('sub').style.display='block'">Menu akun
  <div id="sub" style="display:none"><a href="#profil" onclick="document.getElementById('out').textContent='profil dibuka'">Profil saya</a></div>
</nav>
<div id="card" draggable="true" ondragstart="event.dataTransfer.setData('text','card')" style="width:80px;height:30px;background:#ccc">Kartu A</div>
<div id="done" role="region" aria-label="Kolom Selesai" ondragover="event.preventDefault()"
     ondrop="event.preventDefault(); document.getElementById('out').textContent='kartu dipindah'"
     style="width:200px;height:60px;border:1px solid">Kolom Selesai</div>
<label>Foto profil <input id="foto" type="file" onchange="document.getElementById('out').textContent='terpilih: '+[...this.files].map(f=>f.name).join(',')"></label>
<input id="hidden" type="file" multiple style="display:none" onchange="document.getElementById('out').textContent='lampiran: '+this.files.length">
<button onclick="document.getElementById('hidden').click()">Lampirkan berkas</button>
<a href="/file">Unduh laporan</a>
<table><tr><td>Rp 10.000</td></tr><tr><td>Rp 25.000</td></tr></table>
</main>`

// gaya situs desain: judul di luar <article>, tombol berupa <div> dengan event listener JS
const DESIGN = `<!doctype html><title>Desain</title><body>
<h1>SUDAH BESOK. TIDAK ADA YANG SADAR.</h1><p>Kami membangun toko online yang cepat dan indah untuk merek fashion.</p>
<div id="cta" style="cursor:pointer;display:inline-block">Hubungi Kami</div>
<article><b>Episode 4</b></article><p id="o2">-</p>
<script>document.getElementById('cta').addEventListener('click',()=>{document.getElementById('o2').textContent='form kontak terbuka'})</script></body>`

let http, base, profile, work, session

before(async () => {
  http = createServer((req, res) => {
    if (req.url === '/file') {
      res.setHeader('content-disposition', 'attachment; filename="laporan.csv"')
      res.setHeader('content-type', 'text/csv')
      return res.end('bulan,total\njan,10\n')
    }
    res.setHeader('content-type', 'text/html')
    res.end(req.url === '/design' ? DESIGN : PAGE)
  })
  await new Promise((r) => http.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${http.address().port}`
  profile = mkdtempSync(join(tmpdir(), 'helium-full-'))
  work = join(profile, 'work')
  mkdirSync(work, { recursive: true })
  PORT = await freePort()
  writeFileSync(join(work, 'foto.jpg'), 'fakejpg')
  writeFileSync(join(work, 'cv.pdf'), 'fakepdf')
  writeFileSync(join(profile, 'rahasia.txt'), 'jangan diunggah')
  session = new HeliumSession({
    cdpUrl: `http://127.0.0.1:${PORT}`,
    heliumPath: BIN,
    userDataDir: join(profile, 'browser'),
    extraArgs: ['--headless=new', '--no-sandbox', '--window-size=1200,900'],
    workDir: work,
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

const refOf = (text, label) => {
  const line = text.split('\n').find((l) => l.includes(label))
  assert.ok(line, `element "${label}" not in snapshot:\n${text}`)
  return Number(line.match(/\[(\d+)\]/)[1])
}

browserTest('Helium is launched with anti-throttling flags', async () => {
  const r = await session.open({ url: base })
  assert.match(r.text, /Uji kendali penuh/)
  const args = processCommandLines().find((l) => l.includes(`remote-debugging-port=${PORT}`))
  assert.ok(args, `proses browser dengan remote-debugging-port=${PORT} tidak ditemukan`)
  for (const f of ['--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows']) {
    assert.ok(args.includes(f), `missing ${f}`)
  }
})

browserTest('confirm dialog waits for the agent: dismiss', async () => {
  const snap = await session.snapshot({})
  const r = await session.click({ ref: refOf(snap.text, 'Hapus') })
  assert.match(r.text, /confirm dialog: "Hapus item ini\?"/)
  assert.match(r.text, /helium_dialog/)
  // aksi lain ditolak selama dialog terbuka
  await assert.rejects(session.click({ text: 'Sapa' }), /helium_dialog/)
  assert.match((await session.snapshot({})).text, /confirm dialog/)
  const done = await session.dialog({ action: 'dismiss' })
  assert.match(done.text, /Dismissed confirm/)
  assert.match(done.text, /batal/)
})

browserTest('confirm dialog: accept', async () => {
  const r = await session.click({ text: 'Hapus' })
  assert.match(r.text, /confirm dialog/)
  const done = await session.dialog({ action: 'accept' })
  assert.match(done.text, /dihapus/)
  await assert.rejects(session.dialog({ action: 'accept' }), /No dialog/)
})

browserTest('prompt dialog: agent supplies text', async () => {
  const r = await session.click({ text: 'Sapa' })
  assert.match(r.text, /prompt dialog: "Siapa nama kamu\?" \(default value: "anon"\)/)
  const done = await session.dialog({ action: 'accept', text: 'Budi' })
  assert.match(done.text, /Halo Budi/)
})

browserTest('alert is auto-accepted and reported', async () => {
  const r = await session.click({ text: 'Simpan' })
  assert.match(r.text, /alert "Tersimpan!" — auto-accepted/)
  assert.match(r.text, /alert selesai/)
})

browserTest('hover reveals a menu that can then be clicked', async () => {
  let snap = await session.snapshot({})
  assert.doesNotMatch(snap.text, /Profil saya/)
  const r = await session.hover({ ref: refOf(snap.text, 'Menu akun') })
  assert.match(r.text, /Profil saya/)
  const c = await session.click({ ref: refOf(r.text, 'link "Profil saya"') })
  assert.match(c.text, /profil dibuka/)
})

browserTest('drag and drop', async () => {
  const snap = await session.snapshot({})
  const r = await session.drag({ fromRef: refOf(snap.text, 'Kartu A'), toRef: refOf(snap.text, 'Kolom Selesai') })
  assert.match(r.text, /kartu dipindah/)
})

browserTest('upload into a file input (relative path from workDir)', async () => {
  const snap = await session.snapshot({})
  assert.match(snap.text, /File inputs on page: 2/)
  const r = await session.upload({ ref: refOf(snap.text, 'Foto profil'), paths: ['foto.jpg'] })
  assert.match(r.text, /terpilih: foto\.jpg/)
})

browserTest('upload through a button that opens the file picker', async () => {
  const snap = await session.snapshot({})
  const r = await session.upload({ ref: refOf(snap.text, 'Lampirkan berkas'), paths: ['foto.jpg', join(work, 'cv.pdf')] })
  assert.match(r.text, /lampiran: 2/)
})

browserTest('agent clicks upload button first, then helium_upload fills the open picker', async () => {
  const r = await session.click({ text: 'Lampirkan berkas' })
  assert.match(r.text, /file picker/i)
  const u = await session.upload({ paths: ['cv.pdf'] })
  assert.match(u.text, /via the open file picker/)
  assert.match(u.text, /lampiran: 1/)
})

browserTest('upload outside allowed folders is refused', async () => {
  await assert.rejects(session.upload({ paths: [join(profile, 'rahasia.txt')] }), /not allowed/)
  await assert.rejects(session.upload({ paths: ['../rahasia.txt'] }), /not allowed/)
  // file sistem yang dijamin ada di luar folder yang diizinkan (lintas platform)
  const outside = platform() === 'win32'
    ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'drivers', 'etc', 'hosts')
    : '/etc/passwd'
  await assert.rejects(session.upload({ paths: [outside] }), /not allowed/)
  await assert.rejects(session.open({ url: `file://${join(profile, 'rahasia.txt')}` }), /not allowed/)
})

browserTest('downloads are saved to the download folder and reported', async () => {
  const r = await session.click({ text: 'Unduh laporan' })
  const list = await session.downloadsList({ waitSeconds: 10 })
  const file = join(work, 'downloads', 'laporan.csv')
  assert.match(r.text + list.text, /laporan\.csv/)
  assert.match(list.text, /\[completed\]/)
  assert.equal(readFileSync(file, 'utf8'), 'bulan,total\njan,10\n')
  await session.click({ text: 'Unduh laporan' })
  const again = await session.downloadsList({ waitSeconds: 10 })
  assert.match(again.text, /laporan \(1\)\.csv/)
})

browserTest('evaluate: expressions and statements', async () => {
  const a = await session.evaluate({ code: 'document.title' })
  assert.match(a.text, /"Full Control"/)
  const b = await session.evaluate({ code: 'const cells = [...document.querySelectorAll("td")].map(td => td.innerText)\nreturn cells' })
  assert.match(b.text, /Rp 25\.000/)
  await assert.rejects(session.evaluate({ code: 'throw new Error("boom")' }), /boom/)
})

browserTest('evaluate can be disabled; dialogPolicy can auto-dismiss', async () => {
  const off = new HeliumSession({ allowEvaluate: false })
  assert.ok(!createToolSpecs(off).some((s) => s.name === 'helium_evaluate'))
  await assert.rejects(off.evaluate({ code: '1' }), /disabled/)
  session.config.dialogPolicy = 'dismiss'
  const r = await session.click({ text: 'Hapus' })
  assert.match(r.text, /confirm "Hapus item ini\?" — auto-dismissed/)
  assert.match(r.text, /batal/)
  session.config.dialogPolicy = 'ask'
})

browserTest('design sites: text outside a small <article> is read; JS-only clickable divs get a ref', async () => {
  const r = await session.open({ url: `${base}/design`, newTab: true })
  assert.match(r.text, /SUDAH BESOK\. TIDAK ADA YANG SADAR\./)
  assert.match(r.text, /merek fashion/)
  const line = r.text.split('\n').find((l) => l.includes('"Hubungi Kami"'))
  assert.match(line, /\(clickable\)/)
  const c = await session.click({ ref: Number(line.match(/\[(\d+)\]/)[1]) })
  assert.match(c.text, /form kontak terbuka/)
})
