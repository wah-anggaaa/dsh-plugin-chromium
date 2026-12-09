// Tes fitur LINTAS-BROWSER: menjalankan battery fitur yang sama (download, upload, dialog,
// evaluate, screenshot, tabs, drag/hover, history) pada SETIAP browser Chromium yang terpasang.
//
// Semua browser memakai core yang sama (lib/session.js) dan protokol yang sama (CDP),
// jadi browserType hanya menukar executable — bukan fiturnya.
//
// Browser yang diuji: helium, chrome, edge, brave (yang terpasang di mesin ini).
// Lewati (skip) kalau tidak ada browser lain yang terpasang.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { BrowserSession } from '../lib/session.js'
import { createToolSpecs } from '../lib/tools.js'
import { BROWSER_TYPES, browserCandidates } from '../lib/locate.js'
import { browserExecutableAvailable, freePort, killBrowserOnPort, killBrowserProcess, testInstalledBrowsers } from './helpers.js'

const PAGE = `<!doctype html><title>Cross Browser</title><main>
<h1>Uji lintas browser</h1>
<p id="out">-</p>
<form onsubmit="event.preventDefault(); document.getElementById('out').textContent='cari:'+this.q.value">
  <input name="q" placeholder="Cari produk" aria-label="Cari produk">
  <button type="submit">Cari</button>
</form>
<button onclick="document.getElementById('out').textContent = confirm('Hapus item ini?') ? 'dihapus' : 'batal'">Hapus</button>
<button onclick="document.getElementById('out').textContent = 'Halo ' + prompt('Siapa nama kamu?', 'anon')">Sapa</button>
<nav id="menu" onmouseenter="document.getElementById('sub').style.display='block'">Menu akun
  <div id="sub" style="display:none"><a href="#profil" onclick="document.getElementById('out').textContent='profil dibuka'">Profil saya</a></div>
</nav>
<div id="card" draggable="true" ondragstart="event.dataTransfer.setData('text','card')" style="width:80px;height:30px;background:#ccc">Kartu A</div>
<div id="done" role="region" aria-label="Kolom Selesai" ondragover="event.preventDefault()"
     ondrop="event.preventDefault(); document.getElementById('out').textContent='kartu dipindah'"
     style="width:200px;height:60px;border:1px solid">Kolom Selesai</div>
<label>Foto profil <input id="foto" type=file onchange="document.getElementById('out').textContent='terpilih: '+[...this.files].map(f=>f.name).join(',')"></label>
<input id="hidden" type="file" multiple style="display:none" onchange="document.getElementById('out').textContent='lampiran: '+this.files.length">
<button onclick="document.getElementById('hidden').click()">Lampirkan berkas</button>
<a href="/file">Unduh laporan</a>
<a href="/detail" target="_blank">Buka detail</a>
<button id="late" onclick="setTimeout(()=>{document.getElementById('out').textContent='Selesai dimuat'},700)">Muat lambat</button>
</main>`

const refOf = (text, label) => {
  const line = text.split('\n').find((l) => l.includes(label))
  assert.ok(line, `element "${label}" tidak ada di snapshot:\n${text}`)
  return Number(line.match(/^\[(\d+)\]/)[1])
}

/** Browser Chromium yang benar-benar terpasang di mesin ini. */
function installedBrowsers() {
  return BROWSER_TYPES.filter((type) => browserCandidates(type).some((p) => browserExecutableAvailable(p)))
}

let http, base
const started = []
const startedPids = []

before(async () => {
  http = createServer((req, res) => {
    if (req.url === '/file') {
      res.setHeader('content-disposition', 'attachment; filename="laporan.csv"')
      res.setHeader('content-type', 'text/csv')
      return res.end('bulan,total\njan,10\n')
    }
    res.setHeader('content-type', 'text/html')
    if (req.url === '/detail') return res.end('<!doctype html><title>Detail Produk</title><h1>Detail keyboard</h1>')
    res.end(PAGE)
  })
  await new Promise((r) => http.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${http.address().port}`
})

after(async () => {
  for (const pid of startedPids) killBrowserProcess(pid)
  if (!startedPids.length) for (const p of started) killBrowserOnPort(p)
  http?.close()
  await new Promise((r) => setTimeout(r, 300))
})

for (const type of BROWSER_TYPES) {
  test(`[${type}] seluruh fitur browser bekerja`, async (t) => {
    if (!testInstalledBrowsers) {
      t.skip('DSH_TEST_INSTALLED_BROWSERS=0 — browser terpasang tidak diuji di sini')
      return
    }
    if (!installedBrowsers().includes(type)) {
      t.skip(`${type} tidak terpasang di mesin ini`)
      return
    }
    const port = await freePort()
    const cdp = `http://127.0.0.1:${port}`
    started.push(port)
    const profile = mkdtempSync(join(tmpdir(), `helium-cross-${type}-`))
    const work = join(profile, 'work')
    mkdirSync(work, { recursive: true })
    writeFileSync(join(work, 'foto.jpg'), 'fakejpg')
    writeFileSync(join(work, 'cv.pdf'), 'fakepdf')
    writeFileSync(join(profile, 'rahasia.txt'), 'jangan diunggah')

    const session = new BrowserSession({
      browserType: type,
      cdpUrl: cdp,
      userDataDir: join(profile, 'browser'),
      autoLaunch: true,
      extraArgs: ['--headless=new', '--no-sandbox', '--window-size=1200,900'],
      workDir: work,
      vision: true,
    }, () => {})

    try {
      // --- open + snapshot ---
      const open = await session.open({ url: base })
      assert.match(open.text, /Uji lintas browser/, `${type}: gagal membuka halaman`)

      // --- type + submit ---
      let snap = await session.snapshot({ includeText: false })
      const typed = await session.type({ ref: refOf(snap.text, '"Cari produk"'), text: 'keyboard mekanikal', submit: true })
      assert.match(typed.text, /Typed into/, `${type}: type gagal`)
      assert.match((await session.read({})).text, /cari:keyboard mekanikal/, `${type}: submit gagal`)

      // --- click by text ---
      const clicked = await session.click({ text: 'Cari' })
      assert.match(clicked.text, /Clicked/, `${type}: click gagal`)

      // --- hover ---
      snap = await session.snapshot({ includeText: false })
      const hovered = await session.hover({ ref: refOf(snap.text, '"Menu akun"') })
      assert.match(hovered.text, /Profil saya/, `${type}: hover gagal`)

      // --- drag & drop ---
      snap = await session.snapshot({ includeText: false })
      const dragged = await session.drag({ fromRef: refOf(snap.text, '"Kartu A"'), toRef: refOf(snap.text, '"Kolom Selesai"') })
      assert.match(dragged.text, /Dragged/, `${type}: drag gagal`)
      assert.match((await session.snapshot({})).text, /kartu dipindah/, `${type}: drop tidak berefek`)

      // --- dialog: confirm ---
      const dialogSnap = await session.snapshot({ includeText: false })
      await session.click({ ref: refOf(dialogSnap.text, '"Hapus"') })
      assert.match((await session.snapshot({})).text, /confirm dialog/, `${type}: dialog confirm tidak terdeteksi`)
      const dismissed = await session.dialog({ action: 'dismiss' })
      assert.match(dismissed.text, /Dismissed confirm/, `${type}: dialog dismiss gagal`)
      assert.match((await session.read({})).text, /batal/, `${type}: hasil dialog salah`)

      // --- dialog: prompt dengan teks ---
      await session.click({ text: 'Sapa' })
      const accepted = await session.dialog({ action: 'accept', text: 'Budi' })
      assert.match(accepted.text, /Accepted prompt/, `${type}: dialog prompt gagal`)
      assert.match((await session.read({})).text, /Halo Budi/, `${type}: teks prompt tidak masuk`)

      // --- upload ke input file ---
      snap = await session.snapshot({ includeText: false })
      const uploaded = await session.upload({ ref: refOf(snap.text, '"Foto profil"'), paths: ['foto.jpg'] })
      assert.match(uploaded.text, /terpilih: foto\.jpg/, `${type}: upload gagal`)

      // --- upload lewat tombol yang membuka file picker ---
      await session.click({ text: 'Lampirkan berkas' })
      const picked = await session.upload({ paths: ['cv.pdf'] })
      assert.match(picked.text, /via the open file picker/, `${type}: upload via picker gagal`)
      assert.match((await session.read({})).text, /lampiran: 1/, `${type}: jumlah lampiran salah`)

      // --- upload di luar folder yang diizinkan ditolak ---
      await assert.rejects(session.upload({ paths: [join(profile, 'rahasia.txt')] }), /not allowed/, `${type}: upload di luar folder tidak ditolak`)

      // --- evaluate (JavaScript) ---
      const ev = await session.evaluate({ code: 'document.title' })
      assert.match(ev.text, /"Cross Browser"/, `${type}: evaluate gagal`)

      // --- screenshot (mode visual) ---
      const shot = await session.screenshot({})
      assert.ok(existsSync(shot.path), `${type}: screenshot tidak tersimpan`)
      assert.ok(shot.image?.data?.length > 1000, `${type}: data gambar kosong`)

      // --- mouse di koordinat screenshot ---
      const mouse = await session.mouse({ action: 'click', x: 10, y: 10 })
      assert.match(mouse.text, /click at/, `${type}: helium_mouse gagal`)

      // --- scroll ---
      const scrolled = await session.scroll({ direction: 'bottom' })
      assert.match(scrolled.text, /Scrolled/, `${type}: scroll gagal`)

      // --- history: navigasi lalu back ---
      await session.open({ url: `${base}/detail` })
      const back = await session.history({ action: 'back' })
      assert.match(back.text, /Navigation: back/, `${type}: history back gagal`)
      assert.match((await session.read({})).text, /Uji lintas browser/, `${type}: history back tidak kembali ke halaman utama`)

      // --- tabs: new / list / switch / close ---
      const tabList = await session.tabs({ action: 'list' })
      assert.match(tabList.text, /\[active/, `${type}: daftar tab gagal`)
      const newTab = await session.tabs({ action: 'new' })
      const newId = Number(newTab.text.match(/#(\d+)/)[1])
      assert.ok((await session.tabs({ action: 'list' })).text.includes(`#${newId}`), `${type}: tab baru tidak terdaftar`)
      await session.tabs({ action: 'close', tabId: newId })
      assert.ok(!(await session.tabs({ action: 'list' })).text.includes(`#${newId}`), `${type}: tab tidak tertutup`)

      // --- tab target=_blank ---
      const before = await session.snapshot({ includeText: false })
      const popped = await session.click({ ref: refOf(before.text, '"Buka detail"') })
      assert.match(popped.text, /opened new tab/, `${type}: tab target=_blank tidak diikuti`)
    } finally {
      await session.close()
      if (session.launchedPid) {
        startedPids.push(session.launchedPid)
        killBrowserProcess(session.launchedPid)
      } else {
        killBrowserOnPort(port)
      }
      try { rmSync(profile, { recursive: true, force: true, maxRetries: 3 }) } catch {}
    }
  })
}

test('fitur yang sama tersedia untuk semua tipe browser', () => {
  // Kontrak tool tidak boleh berbeda antar browser: hanya nama tool & parameternya.
  const specsFor = (type) => {
    const s = new BrowserSession({ browserType: type, vision: true })
    return createToolSpecs(s).map((x) => x.name).sort()
  }
  const baseline = specsFor('helium')
  for (const type of BROWSER_TYPES) {
    assert.deepEqual(specsFor(type), baseline, `daftar tool ${type} berbeda dari helium`)
  }
})
