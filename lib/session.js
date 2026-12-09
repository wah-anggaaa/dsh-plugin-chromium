// BrowserSession: koneksi CDP ke browser Chromium (Helium/Chrome/Edge/Brave) + semua aksi browser.
// Tidak bergantung pada DSH sama sekali, jadi bisa dites/dipakai sendiri.
// Alias HeliumSession tetap diekspor agar kode lama tetap jalan.
import { existsSync, mkdirSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, extname, isAbsolute, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { BROWSER_TYPES, defaultUserDataDir, findBrowser, isLoopback, launchBrowser, probeCdp } from './locate.js'
import { collectInPage, drawOverlay, removeOverlay, resizeJpeg } from './snapshot.js'

export const DEFAULTS = Object.freeze({
  cdpUrl: 'http://127.0.0.1:9222',
  autoLaunch: true,
  browserType: 'helium', // 'helium' | 'chrome' | 'edge' | 'brave'
  browserPath: '',       // path eksplisit ke executable browser (kosong = auto-detect)
  heliumPath: '',        // @deprecated — pakai browserPath. Masih didukung agar config lama jalan.
  userDataDir: '',
  extraArgs: [],
  keepActiveInBackground: true,
  openInNewTab: true,
  autoSnapshot: true,
  maxElements: 150,
  maxTextChars: 4000,
  actionTimeoutMs: 8000,
  blockedDomains: [],
  allowCloseUserTabs: false,
  allowRemoteCdp: false,
  workDir: '',
  extraUploadDirs: [],
  downloadDir: '',
  screenshotDir: '',
  dialogPolicy: 'ask',
  allowEvaluate: true,
  requireApproval: ['helium_evaluate', 'helium_upload', 'helium_dialog', 'helium_tabs'],
  vision: false,
  visionMaxWidth: 1280,
  visionQuality: 80,
  visionMarks: true,
  mouseWaitMs: 600,
})

// Flag supaya Helium agen tidak "ditidurkan" saat jendelanya di belakang / di-minimize.
export const BACKGROUND_FLAGS = Object.freeze([
  '--disable-background-timer-throttling',
  '--disable-renderer-backgrounding',
  '--disable-backgrounding-occluded-windows',
])

const expandHome = (p) => (p === '~' || p.startsWith('~/') || p.startsWith('~\\') ? join(homedir(), p.slice(1)) : p)
const safeName = (n) => {
  const clean = (n || 'download').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 150)
  return clean === '.' || clean === '..' || !clean.trim() ? 'download' : clean
}
const AGENT_TAB_MARKER = '__dsh_plugin_chromium_agent_tab__'
const toHost = (value) => String(value ?? '').trim().toLowerCase().replace(/\.+$/, '')
const normalizeDomain = (value) => {
  let domain = String(value ?? '').trim().toLowerCase()
  try {
    domain = new URL(domain.includes('://') ? domain : `http://${domain}`).hostname
  } catch {
    // Invalid entries will simply never match a valid URL hostname.
  }
  return toHost(domain).replace(/^\.+/, '')
}

export class BrowserSession {
  constructor(config = {}, log = () => {}) {
    this.config = { ...DEFAULTS, ...config }
    // backward-compat: heliumPath lama dipetakan ke browserPath kalau browserPath kosong
    if (!this.config.browserPath && this.config.heliumPath) this.config.browserPath = this.config.heliumPath
    // validasi dini: hanya browser berbasis Chromium (CDP) yang didukung
    if (!BROWSER_TYPES.includes(this.config.browserType)) {
      throw new Error(`Unsupported browserType "${this.config.browserType}". `
        + `Supported: ${BROWSER_TYPES.join(', ')} (all Chromium-based; Firefox/Safari use different protocols).`)
    }
    this.log = log
    this.browser = null
    this.active = null          // Page yang sedang dikendalikan
    this.ids = new WeakMap()    // Page -> id tab yang stabil
    this.owned = new WeakSet()  // tab yang dibuka oleh agen
    this.refs = new Map()       // nomor ref -> Frame
    this.nextId = 1
    this.queue = Promise.resolve()
    this.notes = []             // kejadian yang perlu diberitahukan ke agen (dialog, download, …)
    this.pendingDialog = null   // { dialog, page }
    this.pendingChooser = null  // { chooser, page }
    this.inflight = null        // aksi yang tertahan oleh dialog
    this.waiters = new Set()    // dipanggil saat dialog / file chooser muncul
    this.downloads = []         // { file, path, url, status, error? }
    this.reservedDownloadPaths = new Set()
    this.view = null            // screenshot terakhir + URL/scroll/viewport untuk validasi koordinat
    this.visualMode = false
    this.cdp = new WeakMap()    // Page -> CDPSession (untuk screenshot yang diperkecil)
    this.navigationContext = null
    this.navigationSetup = null
    this.navigationErrors = new WeakMap()
    this.launchedPid = null       // PID browser yang diluncurkan sesi (untuk cleanup test/diagnostics)
  }

  /** Jalankan aksi satu per satu (browser bukan tempat yang aman untuk paralel). */
  run(fn) {
    const job = this.queue.catch(() => {}).then(fn)
    this.queue = job.catch(() => {})
    return job
  }

  // ---------- folder kerja ----------

  get workDir() { return resolve(expandHome(this.config.workDir || '~/HeliumAgent')) }
  get downloadDir() { return resolve(expandHome(this.config.downloadDir || join(this.workDir, 'downloads'))) }
  get screenshotDir() { return resolve(expandHome(this.config.screenshotDir || join(this.workDir, 'screenshots'))) }
  get allowedFileDirs() {
    return [this.workDir, this.downloadDir, ...this.config.extraUploadDirs.map((d) => resolve(expandHome(d)))]
  }

  /** Path file lokal hanya boleh dari folder yang diizinkan (cegah agen membaca/mengunggah ~/.ssh dll). */
  resolveAllowedFile(p) {
    const raw = expandHome(String(p).trim())
    const abs = isAbsolute(raw) ? raw : join(this.workDir, raw)
    if (!existsSync(abs)) throw new Error(`File not found: ${abs}`)
    const real = realpathSync(abs)
    const ok = this.allowedFileDirs.some((d) => {
      if (!existsSync(d)) return false
      const rd = realpathSync(d)
      return real === rd || real.startsWith(rd + sep)
    })
    if (!ok) {
      throw new Error(`Access to ${real} is not allowed. Allowed folders: ${this.allowedFileDirs.join(', ')} `
        + '(ask the user to copy the file there, or add the folder to extraUploadDirs).')
    }
    if (!statSync(real).isFile()) throw new Error(`Not a file: ${real}`)
    return real
  }

  // ---------- navigasi & koneksi ----------

  assertHostAllowed(host) {
    const normalized = normalizeDomain(host)
    const blocked = this.config.blockedDomains
      .map(normalizeDomain)
      .filter(Boolean)
      .find((domain) => normalized === domain || normalized.endsWith(`.${domain}`))
    if (blocked) throw new Error(`Domain ${normalized} is blocked by plugin config (blockedDomains).`)
  }

  /** Pemeriksaan untuk navigasi yang sudah terjadi di halaman, tanpa mengubah aturan scheme helium_open. */
  assertNavigationAllowed(raw) {
    const url = new URL(raw)
    if (url.protocol === 'http:' || url.protocol === 'https:') this.assertHostAllowed(url.hostname)
    else if (url.protocol === 'file:') this.resolveAllowedFile(fileURLToPath(url))
  }

  async navigationRoute(route) {
    const request = route.request()
    if (request.isNavigationRequest()) {
      try {
        this.assertNavigationAllowed(request.url())
      } catch (err) {
        try {
          this.navigationErrors.set(request.frame().page(), err)
        } catch {
          // The frame may disappear while a navigation is being aborted.
        }
        await route.abort('blockedbyclient').catch(() => {})
        return
      }
    }
    await route.continue()
  }

  async installNavigationGuard(ctx) {
    if (this.navigationContext === ctx) return
    this.navigationContext = ctx
    this.navigationSetup = ctx.route('**/*', (route) => this.navigationRoute(route))
    await this.navigationSetup
  }

  raiseNavigationError(page) {
    const blocked = this.navigationErrors.get(page)
    if (blocked) {
      this.navigationErrors.delete(page)
      throw blocked
    }
    this.assertNavigationAllowed(page.url())
  }

  async markOwnedPage(page) {
    this.owned.add(page)
    await page.evaluate((marker) => {
      if (window.name !== marker) window.name = marker
    }, AGENT_TAB_MARKER).catch(() => {})
  }

  async restoreOwnership(page) {
    const owned = await page.evaluate((marker) => window.name === marker, AGENT_TAB_MARKER).catch(() => false)
    if (owned) this.owned.add(page)
  }

  async connect() {
    if (this.browser?.isConnected()) return this.browser
    const { cdpUrl, allowRemoteCdp, autoLaunch, browserType } = this.config
    if (!isLoopback(cdpUrl) && !allowRemoteCdp) {
      throw new Error(`Refusing non-loopback CDP endpoint ${cdpUrl} (CDP has no authentication). Set allowRemoteCdp to override.`)
    }
    if (!(await probeCdp(cdpUrl))) {
      if (!autoLaunch) {
        throw new Error(`Browser (${browserType}) is not reachable on ${cdpUrl}. Start it with --remote-debugging-port, or enable autoLaunch.`)
      }
      const executable = findBrowser(this.config.browserPath, browserType)
      const userDataDir = resolve(expandHome(this.config.userDataDir || defaultUserDataDir(browserType)))
      const extraArgs = [...(this.config.keepActiveInBackground ? BACKGROUND_FLAGS : []), ...this.config.extraArgs]
      this.log(`launching ${browserType} (${executable}, profile: ${userDataDir})`)
      await launchBrowser({
        executable,
        cdpUrl,
        userDataDir,
        extraArgs,
        browserType,
        onSpawn: (child) => { this.launchedPid = child.pid ?? null },
      })
    }
    const connected = await chromium.connectOverCDP(cdpUrl)
    this.browser = connected
    connected.on('disconnected', () => {
      if (this.browser !== connected) return
      this.browser = null
      this.active = null
      this.refs.clear()
      this.pendingDialog = null
      this.pendingChooser = null
      this.navigationContext = null
      this.navigationSetup = null
      this.invalidateView()
    })
    const ctx = this.context()
    await this.installNavigationGuard(ctx)
    const pages = ctx.pages()
    for (const p of pages) this.track(p, false)
    for (const p of pages) await this.restoreOwnership(p)
    ctx.on('page', (p) => this.track(p, false))
    return this.browser
  }

  context() {
    const ctx = this.browser.contexts()[0]
    if (!ctx) throw new Error(`${this.config.browserType} has no browser context (is a window open?)`)
    return ctx
  }

  track(page, owned) {
    if (!this.ids.has(page)) {
      this.ids.set(page, this.nextId++)
      // tab baru yang muncul dari tab milik agen (target=_blank / window.open) ikut jadi milik agen
      page.on('popup', (popup) => {
        const owned = this.owned.has(page)
        this.track(popup, owned)
        if (owned) void this.markOwnedPage(popup)
        if (page === this.active) { this.active = popup; this.refs.clear(); this.invalidateView() }
      })
      page.on('framenavigated', (frame) => {
        if (frame === page.mainFrame()) {
          this.refs.clear()
          this.invalidateView(page)
        }
      })
      page.on('dialog', (dialog) => this.onDialog(page, dialog))
      // listener ini membuat dialog "pilih file" bawaan OS tidak muncul; agen memakai helium_upload
      page.on('filechooser', (chooser) => {
        this.pendingChooser = { chooser, page }
        this.notes.push(`A file picker opened (${chooser.isMultiple() ? 'multiple files' : 'single file'}). Use helium_upload to choose file(s).`)
        this.wake()
      })
      page.on('download', (d) => {
        void this.onDownload(d).catch((err) => {
          this.log(`download handler failed: ${err.message.split('\\n')[0]}`)
        })
      })
      page.on('close', () => {
        if (this.pendingDialog?.page === page) this.pendingDialog = null
        if (this.pendingChooser?.page === page) this.pendingChooser = null
      })
    }
    if (owned) this.owned.add(page)
    return this.ids.get(page)
  }

  wake() {
    for (const w of this.waiters) w()
  }

  async page({ create = false } = {}) {
    await this.connect()
    if (this.active && !this.active.isClosed() && !create) return this.active
    const p = await this.context().newPage()
    this.track(p, true)
    await this.markOwnedPage(p)
    this.active = p
    this.refs.clear()
    this.invalidateView()
    return p
  }

  async close() {
    // Hanya memutus koneksi. Browser dan tab-tabnya tetap terbuka.
    const b = this.browser
    this.browser = null
    if (b) await b.close().catch(() => {})
  }

  // ---------- dialog (alert / confirm / prompt / beforeunload) ----------

  onDialog(page, dialog) {
    const type = dialog.type()
    this.invalidateView(page)
    const msg = dialog.message().slice(0, 300)
    const policy = this.config.dialogPolicy
    if (type === 'alert' || type === 'beforeunload' || policy !== 'ask') {
      const accept = type === 'alert' || type === 'beforeunload' || policy === 'accept'
      const p = accept ? dialog.accept(type === 'prompt' ? dialog.defaultValue() : undefined) : dialog.dismiss()
      p.catch(() => {})
      this.notes.push(`Page showed ${type} "${msg}" — auto-${accept ? 'accepted' : 'dismissed'}.`)
      return
    }
    this.pendingDialog = { dialog, page }
    this.invalidateView(page)
    this.wake()
  }

  describeDialog() {
    const { dialog, page } = this.pendingDialog
    const extra = dialog.type() === 'prompt' ? ` (default value: "${dialog.defaultValue()}")` : ''
    return `⚠ Tab #${this.ids.get(page)} is showing a ${dialog.type()} dialog: "${dialog.message().slice(0, 300)}"${extra}\n`
      + 'The page is frozen until you answer it. Call helium_dialog with action "accept" or "dismiss" '
      + '(ask the user first if the dialog confirms something irreversible).'
  }

  assertNoDialog() {
    if (this.pendingDialog && !this.pendingDialog.page.isClosed()) throw new Error(this.describeDialog())
    this.pendingDialog = null
  }

  /**
   * Jalankan aksi, tapi kembali lebih cepat kalau aksi itu memunculkan dialog yang harus dijawab
   * (selama dialog terbuka, Playwright menahan aksi tersebut).
   */
  async guard(promise) {
    const settled = promise.then((value) => ({ value }), (error) => ({ error }))
    let wakeUp
    const interrupted = new Promise((r) => { wakeUp = r })
    const waiter = () => { if (this.pendingDialog) wakeUp({ dialog: true }) }
    this.waiters.add(waiter)
    try {
      const r = await Promise.race([settled, interrupted])
      if (r.dialog) { this.inflight = settled; return { interrupted: true } }
      if (r.error) throw r.error
      return { interrupted: false, value: r.value }
    } finally {
      this.waiters.delete(waiter)
    }
  }

  dialog({ action, text }) {
    return this.run(async () => {
      if (!this.pendingDialog || this.pendingDialog.page.isClosed()) {
        this.pendingDialog = null
        throw new Error('No dialog is currently open.')
      }
      const { dialog, page } = this.pendingDialog
      const desc = `${dialog.type()} "${dialog.message().slice(0, 120)}"`
      this.pendingDialog = null
      this.invalidateView(page)
      if (action === 'accept') await dialog.accept(text ?? (dialog.type() === 'prompt' ? dialog.defaultValue() : undefined))
      else await dialog.dismiss()
      // biarkan aksi yang tadi tertahan selesai
      if (this.inflight) {
        await Promise.race([this.inflight, new Promise((r) => setTimeout(r, 10000))])
        this.inflight = null
      }
      if (this.pendingDialog) return { text: `${action === 'accept' ? 'Accepted' : 'Dismissed'} ${desc}.\n\n${this.describeDialog()}`, url: page.url(), title: '' }
      return this.after(this.active ?? page, `${action === 'accept' ? 'Accepted' : 'Dismissed'} ${desc}.`)
    })
  }

  // ---------- download ----------

  async onDownload(download) {
    let entry = null
    let name = 'download'
    let path = ''
    try {
      mkdirSync(this.downloadDir, { recursive: true })
      name = safeName(download.suggestedFilename())
      path = join(this.downloadDir, name)
      for (let i = 1; existsSync(path) || this.reservedDownloadPaths.has(path); i++) {
        const ext = extname(name)
        path = join(this.downloadDir, `${basename(name, ext)} (${i})${ext}`)
      }
      const root = resolve(this.downloadDir)
      const resolved = resolve(path)
      if (resolved !== root && !resolved.startsWith(root + sep)) throw new Error('Download filename escaped the download folder.')
      this.reservedDownloadPaths.add(path)
      entry = { file: basename(path), path, url: download.url(), status: 'downloading' }
      this.downloads.push(entry)
      await download.saveAs(path)
      entry.status = 'completed'
      entry.size = statSync(path).size
      this.notes.push(`Download completed: ${path} (${entry.size} bytes)`)
    } catch (err) {
      if (entry) {
        entry.status = 'failed'
        entry.error = err.message.split('\n')[0]
      }
      this.notes.push(`Download failed: ${name} — ${err.message.split('\n')[0]}`)
      throw err
    } finally {
      if (path) this.reservedDownloadPaths.delete(path)
    }
  }

  downloadsList({ waitSeconds = 0 }) {
    return this.run(async () => {
      const deadline = Date.now() + Math.min(waitSeconds, 120) * 1000
      // Event download sometimes arrives shortly after the click, so wait for a new entry to appear first
      const seen = this.downloads.length
      while (Date.now() < deadline && this.downloads.length === seen) {
        await new Promise((r) => setTimeout(r, 200))
      }
      // Then wait for the download that is already in progress to finish
      while (Date.now() < deadline && this.downloads.some((d) => d.status === 'downloading')) {
        await new Promise((r) => setTimeout(r, 300))
      }
      const lines = this.downloads.map((d, i) =>
        `${i + 1}. [${d.status}] ${d.path}${d.size !== undefined ? ` (${d.size} bytes)` : ''}${d.error ? ` — ${d.error}` : ''}`)
      this.notes = this.notes.filter((n) => !n.startsWith('Download'))
      return { text: `Download folder: ${this.downloadDir}\n${lines.join('\n') || '(no downloads in this session)'}`, url: '', title: '' }
    })
  }

  // ---------- util ----------

  invalidateView(page) {
    if (!page || !this.view || this.view.page === page) {
      this.view = null
      this.visualMode = false
    }
  }

  checkUrl(raw) {
    let url = raw.trim()
    if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) url = `https://${url}`
    const u = new URL(url)
    if (!['http:', 'https:', 'file:', 'about:'].includes(u.protocol)) throw new Error(`Unsupported URL scheme: ${u.protocol}`)
    if (u.protocol === 'file:') this.resolveAllowedFile(fileURLToPath(u)) // file lokal hanya dari folder kerja
    this.assertHostAllowed(u.hostname)
    return u.href
  }

  async settle(page) {
    await page.waitForLoadState('domcontentloaded', { timeout: 10000 }).catch(() => {})
    await page.waitForLoadState('networkidle', { timeout: 1500 }).catch(() => {})
  }

  locator(ref) {
    const frame = this.refs.get(Number(ref))
    if (!frame || frame.isDetached()) {
      throw new Error(`Unknown or stale ref [${ref}]. Call helium_snapshot to get fresh refs.`)
    }
    return frame.locator(`[data-dsh-ref="${Number(ref)}"]`).first()
  }

  header(page, title) {
    return `Tab #${this.ids.get(page)}${this.owned.has(page) ? '' : ' (user tab)'} · ${title || '(untitled)'}\nURL: ${page.url()}`
  }

  takeNotes() {
    if (!this.notes.length) return ''
    const out = this.notes.map((n) => `• ${n}`).join('\n')
    this.notes = []
    return `${out}\n\n`
  }

  /** Hasil standar setelah sebuah aksi: ringkasan + (opsional) snapshot terbaru. */
  async after(page, message) {
    if (this.pendingDialog) return { text: `${message}\n\n${this.describeDialog()}`, url: page.url(), title: '' }
    await this.settle(page)
    await new Promise((r) => setTimeout(r, 50)) // beri kesempatan event download/dialog masuk
    this.raiseNavigationError(page)
    if (this.pendingDialog) return { text: `${message}\n\n${this.describeDialog()}`, url: page.url(), title: '' }
    const notes = this.takeNotes()
    if (this.config.autoSnapshot) {
      // sertakan teks halaman (lebih pendek) supaya agen melihat efek aksinya
      const snap = await this.snapshotOf(page, { includeText: true, textLimit: Math.min(this.config.maxTextChars, 1500) })
      return { text: `${message}\n\n${notes}${snap.text}`, url: page.url(), title: snap.title }
    }
    const title = await page.title().catch(() => '')
    return { text: `${message}\n${notes}${this.header(page, title)}`, url: page.url(), title }
  }

  /** Bungkus aksi: tolak kalau ada dialog, jalankan, tangani dialog yang muncul di tengah aksi. */
  async act(page, message, fn, { visual = false } = {}) {
    this.assertNoDialog()
    const label = (v) => (typeof message === 'function' ? message(v) : message)
    let r
    try {
      r = await this.guard(fn())
    } catch (err) {
      try { this.raiseNavigationError(page) } catch (blocked) { throw blocked }
      throw err
    }
    if (r.interrupted) return { text: `${label(false)} → the page opened a dialog.\n\n${this.describeDialog()}`, url: page.url(), title: '' }
    const target = this.active && !this.active.isClosed() ? this.active : page
    if (visual) { await this.settle(target); return this.visualResult(target, label(r.value)) }
    return this.after(target, label(r.value))
  }

  // ---------- snapshot ----------

  async snapshotOf(page, { includeText = true, textLimit } = {}) {
    if (this.pendingDialog) return { text: this.describeDialog(), url: page.url(), title: '', elements: 0 }
    const { maxElements } = this.config
    const maxTextChars = textLimit ?? this.config.maxTextChars
    this.refs.clear()
    let next = 1
    const sections = []
    let mainText = ''
    let scroll = null
    let fileInputs = 0
    const frames = page.frames().filter((f) => !f.isDetached()).slice(0, 15)
    for (const frame of frames) {
      const isMain = frame === page.mainFrame()
      if (!isMain && (frame.url() === 'about:blank' || frame.url() === '')) continue
      const budget = maxElements - (next - 1)
      if (budget <= 0) break
      let res
      try {
        res = await frame.evaluate(collectInPage, {
          start: next, maxElements: budget, maxText: maxTextChars, includeText: includeText && isMain,
        })
      } catch {
        continue // frame tidak bisa diakses (mis. sedang navigasi)
      }
      for (let r = next; r < res.next; r++) this.refs.set(r, frame)
      next = res.next
      fileInputs += res.fileInputs
      if (isMain) { mainText = res.text; scroll = res.scroll }
      if (res.lines.length) {
        const label = isMain ? `Interactive elements (${res.lines.length} of ${res.total})`
          : `iframe ${frame.url().slice(0, 80)}`
        sections.push(`--- ${label} ---\n${res.lines.join('\n')}`)
      }
    }
    const title = await page.title().catch(() => '')
    let text = this.header(page, title)
    if (scroll) text += `\nScroll: ${scroll.y}/${scroll.max}px`
    if (fileInputs) text += `\nFile inputs on page: ${fileInputs} (use helium_upload)`
    if (this.pendingChooser && this.pendingChooser.page === page) text += '\n⚠ A file picker is open — use helium_upload.'
    text += `\n\n${sections.join('\n\n') || '(no interactive elements found)'}`
    if (mainText) text += `\n\n--- Page text ---\n${mainText}`
    return { text, url: page.url(), title, elements: next - 1 }
  }

  // ---------- aksi (dipanggil oleh tool) ----------

  open({ url, newTab }) {
    return this.run(async () => {
      const target = this.checkUrl(url)
      this.visualMode = false
      await this.connect()
      this.assertNoDialog()
      const wantNew = newTab ?? (this.config.openInNewTab && !(this.active && this.owned.has(this.active)))
      const page = await this.page({ create: wantNew })
      this.invalidateView(page)
      let status = ''
      let r
      try {
        r = await this.guard(page.goto(target, { waitUntil: 'domcontentloaded', timeout: 30000 }))
      } catch (err) {
        try { this.raiseNavigationError(page) } catch (blocked) { throw blocked }
        throw err
      }
      this.refs.clear()
      if (r.interrupted) return { text: `Opening ${target} → the page opened a dialog.\n\n${this.describeDialog()}`, url: page.url(), title: '' }
      if (r.value) status = ` (HTTP ${r.value.status()})`
      await this.settle(page)
      this.raiseNavigationError(page)
      if (this.pendingDialog) return { text: `Opened ${target}${status}\n\n${this.describeDialog()}`, url: page.url(), title: '' }
      const notes = this.takeNotes()
      const snap = await this.snapshotOf(page, { includeText: true })
      return { text: `Opened ${target}${status}\n\n${notes}${snap.text}`, url: page.url(), title: snap.title }
    })
  }

  snapshot({ includeText = true } = {}) {
    return this.run(async () => {
      const page = await this.page()
      this.invalidateView(page)
      if (!this.pendingDialog) await this.settle(page)
      const notes = this.takeNotes()
      const { text, url, title } = await this.snapshotOf(page, { includeText })
      return { text: notes + text, url, title }
    })
  }

  click({ ref, text, double = false, button = 'left' }) {
    return this.run(async () => {
      const page = await this.page()
      this.invalidateView(page)
      this.assertNoDialog()
      const t = this.config.actionTimeoutMs
      let loc
      if (ref !== undefined) loc = this.locator(ref)
      else if (text) {
        const byRole = page.getByRole('button', { name: text }).or(page.getByRole('link', { name: text }))
        loc = (await byRole.count()) ? byRole.first() : page.getByText(text, { exact: false }).first()
      } else throw new Error('Provide either "ref" or "text".')
      const opts = { timeout: t, clickCount: double ? 2 : 1, button }
      const label = ref !== undefined ? `[${ref}]` : `"${text}"`
      return this.act(page, (popped) => `Clicked ${label}${popped ? ' → opened new tab' : ''}.`, async () => {
        try {
          await loc.click(opts)
        } catch (err) {
          if (this.pendingDialog) throw err
          // elemen tertutup overlay dsb → coba paksa
          this.log(`click fallback: ${err.message.split('\n')[0]}`)
          await loc.click({ ...opts, force: true, timeout: Math.min(t, 3000) })
        }
        await page.waitForTimeout(150) // beri waktu event "popup" (tab baru) muncul
        return this.active !== page
      })
    })
  }

  type({ ref, text, replace = true, submit = false }) {
    if (ref === undefined || ref === null) return this.typeFocused({ text, submit })
    return this.run(async () => {
      const page = await this.page()
      this.invalidateView(page)
      this.assertNoDialog()
      const loc = this.locator(ref)
      const t = this.config.actionTimeoutMs
      return this.act(page, `Typed into [${ref}]${submit ? ' and pressed Enter' : ''}.`, async () => {
        const tag = await loc.evaluate((el) => el.tagName, null, { timeout: t })
        if (tag === 'SELECT') {
          try { await loc.selectOption({ label: text }, { timeout: t }) } catch { await loc.selectOption(text, { timeout: t }) }
        } else if (replace) {
          try {
            await loc.fill(text, { timeout: t })
          } catch {
            await loc.click({ timeout: t })
            await page.keyboard.press('ControlOrMeta+A')
            await page.keyboard.type(text, { delay: 15 })
          }
        } else {
          await loc.click({ timeout: t })
          await page.keyboard.type(text, { delay: 15 })
        }
        if (submit) await loc.press('Enter', { timeout: t })
      })
    })
  }

  press({ key }) {
    return this.run(async () => {
      const page = await this.page()
      return this.act(page, `Pressed ${key}.`, () => page.keyboard.press(key),
        { visual: this.isVisual(page) })
    })
  }

  hover({ ref }) {
    return this.run(async () => {
      const page = await this.page()
      this.invalidateView(page)
      this.assertNoDialog()
      const loc = this.locator(ref)
      return this.act(page, `Hovering over [${ref}].`, async () => {
        await loc.hover({ timeout: this.config.actionTimeoutMs })
        await page.waitForTimeout(400) // menu hover biasanya beranimasi
      })
    })
  }

  drag({ fromRef, toRef }) {
    return this.run(async () => {
      const page = await this.page()
      this.invalidateView(page)
      this.assertNoDialog()
      const src = this.locator(fromRef)
      const dst = this.locator(toRef)
      const t = this.config.actionTimeoutMs
      return this.act(page, `Dragged [${fromRef}] onto [${toRef}].`, async () => {
        try {
          await src.dragTo(dst, { timeout: t })
        } catch {
          // fallback manual: gerakan mouse pelan (untuk library DnD yang butuh banyak event mousemove)
          const a = await src.boundingBox()
          const b = await dst.boundingBox()
          if (!a || !b) throw new Error('Drag source or target is not visible.')
          await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
          await page.mouse.down()
          await page.mouse.move(a.x + a.width / 2 + 5, a.y + a.height / 2 + 5, { steps: 3 })
          await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 20 })
          await page.mouse.up()
        }
        await page.waitForTimeout(300)
      })
    })
  }

  upload({ ref, paths }) {
    return this.run(async () => {
      const page = await this.page()
      this.invalidateView(page)
      this.assertNoDialog()
      const list = (Array.isArray(paths) ? paths : [paths]).filter(Boolean)
      if (!list.length) throw new Error('Provide at least one file path.')
      const files = list.map((p) => this.resolveAllowedFile(p))
      const t = this.config.actionTimeoutMs
      const names = files.map((f) => basename(f)).join(', ')

      // 1) file picker sudah terbuka (mis. setelah agen klik tombol "Upload")
      if (this.pendingChooser && !this.pendingChooser.page.isClosed()) {
        const { chooser } = this.pendingChooser
        this.pendingChooser = null
        this.notes = this.notes.filter((n) => !n.startsWith('A file picker opened'))
        await chooser.setFiles(files, { timeout: t })
        return this.after(page, `Uploaded ${names} via the open file picker.`)
      }
      // 2) ref ke <input type=file> atau ke tombol yang membuka file picker
      if (ref !== undefined) {
        const loc = this.locator(ref)
        const isInput = await loc.evaluate((el) => el.tagName === 'INPUT' && el.type === 'file', null, { timeout: t })
        if (isInput) {
          await loc.setInputFiles(files, { timeout: t })
          return this.after(page, `Uploaded ${names} into [${ref}].`)
        }
        const opened = new Promise((r) => {
          const w = () => { if (this.pendingChooser) r(true) }
          this.waiters.add(w)
          setTimeout(() => { this.waiters.delete(w); r(false) }, t)
        })
        await loc.click({ timeout: t })
        if (!(await opened)) throw new Error(`Clicking [${ref}] did not open a file picker.`)
        const { chooser } = this.pendingChooser
        this.pendingChooser = null
        this.notes = this.notes.filter((n) => !n.startsWith('A file picker opened'))
        await chooser.setFiles(files, { timeout: t })
        return this.after(page, `Uploaded ${names} via [${ref}].`)
      }
      // 3) tanpa ref: pakai satu-satunya <input type=file> di halaman (sering disembunyikan)
      const inputs = page.locator('input[type=file]')
      const count = await inputs.count()
      if (count === 0) throw new Error('No file input on this page. Click the upload button first, or pass a ref.')
      if (count > 1) throw new Error(`This page has ${count} file inputs; pass the ref of the upload button/input.`)
      await inputs.first().setInputFiles(files, { timeout: t })
      return this.after(page, `Uploaded ${names}.`)
    })
  }

  evaluate({ code }) {
    return this.run(async () => {
      if (!this.config.allowEvaluate) throw new Error('helium_evaluate is disabled (allowEvaluate=false).')
      const page = await this.page()
      this.invalidateView(page)
      this.assertNoDialog()
      // ekspresi dulu; kalau berupa beberapa statement, jalankan sebagai badan fungsi async
      const run = async () => {
        try {
          return await page.evaluate(`(async () => (${code}\n))()`)
        } catch (err) {
          if (!/SyntaxError/.test(err.message)) throw err
          return await page.evaluate(`(async () => {\n${code}\n})()`)
        }
      }
      let r
      try {
        r = await this.guard(run())
      } catch (err) {
        try { this.raiseNavigationError(page) } catch (blocked) { throw blocked }
        throw err
      }
      if (r.interrupted) return { text: `Script opened a dialog.\n\n${this.describeDialog()}`, url: page.url(), title: '' }
      await this.settle(page)
      this.raiseNavigationError(page)
      let out
      try { out = r.value === undefined ? 'undefined' : JSON.stringify(r.value, null, 2) } catch { out = String(r.value) }
      if (out.length > 8000) out = out.slice(0, 8000) + `\n… [truncated ${out.length - 8000} chars]`
      return { text: `Result:\n${out}`, url: page.url(), title: await page.title().catch(() => '') }
    })
  }

  scroll({ direction = 'down', amount = 1 }) {
    return this.run(async () => {
      const page = await this.page()
      this.invalidateView(page)
      return this.act(page, `Scrolled ${direction}.`, async () => {
        if (direction === 'top' || direction === 'bottom') {
          await page.evaluate((d) => {
            const se = document.scrollingElement || document.documentElement
            se.scrollTo({ top: d === 'top' ? 0 : se.scrollHeight, behavior: 'instant' })
          }, direction)
        } else {
          const vp = page.viewportSize() ?? await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))
          await page.mouse.move(vp.width / 2, vp.height / 2)
          await page.mouse.wheel(0, (direction === 'up' ? -1 : 1) * vp.height * 0.8 * amount)
          await page.waitForTimeout(300)
        }
      })
    })
  }

  history({ action }) {
    return this.run(async () => {
      const page = await this.page()
      this.invalidateView(page)
      // 'commit' karena halaman dari back-forward cache tidak memicu event load lagi
      const opts = { waitUntil: 'commit', timeout: 20000 }
      return this.act(page, `Navigation: ${action}.`, async () => {
        if (action === 'back') await page.goBack(opts)
        else if (action === 'forward') await page.goForward(opts)
        else await page.reload(opts)
        this.refs.clear()
      })
    })
  }

  read({ ref, offset = 0, maxChars = 12000 }) {
    return this.run(async () => {
      const page = await this.page()
      this.assertNoDialog()
      const full = ref !== undefined
        ? await this.locator(ref).innerText({ timeout: this.config.actionTimeoutMs })
        : await page.evaluate(() => document.body?.innerText ?? '')
      const text = full.replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim()
      const chunk = text.slice(offset, offset + maxChars)
      const end = offset + chunk.length
      const more = end < text.length ? `\n\n… [${text.length - end} more chars — call helium_read with offset=${end}]` : ''
      const title = await page.title().catch(() => '')
      return { text: `${this.header(page, title)}\nChars ${offset}-${end} of ${text.length}\n\n${chunk}${more}`, url: page.url(), title }
    })
  }

  wait({ text, seconds = 5 }) {
    return this.run(async () => {
      const page = await this.page()
      this.invalidateView(page)
      const ms = Math.min(Math.max(seconds, 0.2), 60) * 1000
      if (text) {
        return this.act(page, `"${text}" is now visible.`,
          () => page.getByText(text, { exact: false }).first().waitFor({ state: 'visible', timeout: ms }))
      }
      return this.act(page, `Waited ${ms / 1000}s.`, () => page.waitForTimeout(ms))
    })
  }

  tabs({ action = 'list', tabId }) {
    return this.run(async () => {
      await this.connect()
      this.invalidateView()
      const pages = this.context().pages()
      for (const p of pages) this.track(p, false)
      const find = () => {
        const p = pages.find((x) => this.ids.get(x) === Number(tabId))
        if (!p) throw new Error(`No tab #${tabId}. Use action=list.`)
        return p
      }
      if (action === 'new') {
        const p = await this.page({ create: true })
        return { text: `Opened new tab #${this.ids.get(p)}.`, url: p.url(), title: '' }
      }
      if (action === 'switch') {
        const p = find()
        this.active = p
        this.refs.clear()
        return this.after(p, `Now controlling tab #${tabId}.`)
      }
      if (action === 'close') {
        const p = find()
        if (!this.owned.has(p) && !this.config.allowCloseUserTabs) {
          throw new Error(`Tab #${tabId} belongs to the user; closing it is not allowed (allowCloseUserTabs=false).`)
        }
        await p.close({ runBeforeUnload: false })
        if (this.active === p) {
          // fallen back to another agent tab so the next action doesn't land on a blank page
          this.active = this.context().pages().find((x) => !x.isClosed() && this.owned.has(x)) ?? null
        }
        return { text: `Closed tab #${tabId}.`, url: '', title: '' }
      }
      const lines = await Promise.all(pages.map(async (p) => {
        const id = this.ids.get(p)
        const flags = [p === this.active && 'active', this.owned.has(p) ? 'agent' : 'user'].filter(Boolean).join(', ')
        const dlg = this.pendingDialog?.page === p ? ' ⚠ dialog open' : ''
        return `#${id} [${flags}]${dlg} ${await p.title().catch(() => '')} — ${p.url()}`
      }))
      return { text: lines.join('\n') || '(no tabs)', url: this.active?.url() ?? '', title: '' }
    })
  }

  /** Ketik ke elemen yang sedang fokus (mis. setelah helium_mouse klik di canvas / editor). */
  typeFocused({ text, submit = false }) {
    return this.run(async () => {
      const page = await this.page()
      return this.act(page, `Typed into the focused element${submit ? ' and pressed Enter' : ''}.`, async () => {
        await page.keyboard.type(text, { delay: 15 })
        if (submit) await page.keyboard.press('Enter')
      }, { visual: this.isVisual(page) })
    })
  }

  // ---------- mode visual (untuk model yang bisa membaca gambar) ----------

  async cdpFor(page) {
    let c = this.cdp.get(page)
    if (!c) { c = await page.context().newCDPSession(page); this.cdp.set(page, c) }
    return c
  }

  async visualState(page) {
    return page.evaluate(() => {
      const key = '__dsh_visual_state__'
      if (!window[key] || typeof window[key].documentToken !== 'string' || typeof window[key].mutations !== 'number') {
        let mutations = 0
        const isOverlayNode = (node) => {
          if (!node) return false
          if (node.nodeType === 1 && (node.id === '__dsh_overlay' || node.closest?.('#__dsh_overlay'))) return true
          return node.getRootNode?.().host?.id === '__dsh_overlay'
        }
        const observer = new MutationObserver((records) => {
          const relevant = records.some((record) => {
            if (record.type === 'attributes' && record.attributeName === 'data-dsh-ref') return false
            if (isOverlayNode(record.target)) return false
            if (record.type === 'childList') {
              const nodes = [...record.addedNodes, ...record.removedNodes]
              if (nodes.length && nodes.every(isOverlayNode)) return false
            }
            return true
          })
          if (relevant) mutations++
        })
        observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true })
        window[key] = { documentToken: `${Date.now()}:${Math.random()}`, get mutations() { return mutations } }
        // Keep the observer reachable through the page global without exposing it to the model.
        window[key].observer = observer
      }
      const v = window.visualViewport
      return {
        width: v ? v.width : innerWidth,
        height: v ? v.height : innerHeight,
        x: v ? v.pageLeft : scrollX,
        y: v ? v.pageTop : scrollY,
        documentToken: window[key].documentToken,
        mutations: window[key].mutations,
        documentWidth: document.documentElement.scrollWidth,
        documentHeight: document.documentElement.scrollHeight,
      }
    })
  }

  async stableVisualState(page) {
    let state = await this.visualState(page)
    const sameViewport = (a, b) => a.width === b.width && a.height === b.height && a.x === b.x && a.y === b.y
    // Playwright temporarily changes the emulated viewport for full-page screenshots. Wait
    // until the restoration has reached two consecutive animation frames before taking a
    // mapped screenshot; otherwise the image and the later mouse baseline can disagree.
    for (let i = 0; i < 4; i++) {
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve))).catch(() => {})
      const next = await this.visualState(page).catch(() => state)
      if (sameViewport(state, next)) return next
      state = next
    }
    return state
  }

  /**
   * Ambil screenshot viewport yang diperkecil ke visionMaxWidth (JPEG), opsional dengan kotak bernomor
   * di atas setiap [ref] dan grid koordinat. Koordinat gambar dipetakan ke CSS px untuk helium_mouse.
   */
  async capture(page, { marks = this.config.visionMarks, grid = false, fullPage = false } = {}) {
    mkdirSync(this.screenshotDir, { recursive: true })
    const stamp = `tab${this.ids.get(page)}-${Date.now()}`
    if (fullPage) {
      this.invalidateView(page)
      const path = join(this.screenshotDir, `${stamp}-full.jpg`)
      const buf = await page.screenshot({ path, fullPage: true, type: 'jpeg', quality: this.config.visionQuality, scale: 'css' })
      await this.stableVisualState(page)
      return { path, data: buf.toString('base64'), mediaType: 'image/jpeg', width: 0, height: 0, mapped: false }
    }
    const state = await this.stableVisualState(page)
    const vp = { w: state.width, h: state.height, x: state.x, y: state.y }
    let marked = 0
    if (marks || grid) {
      if (marks) await this.snapshotOf(page, { includeText: false }) // perbarui nomor ref dulu
      // label grid ditulis dalam koordinat gambar akhir
      const scale = Math.min(1, this.config.visionMaxWidth / vp.w)
      marked = await page.evaluate(drawOverlay, { marks, grid, scale }).catch(() => 0)
    }
    // Ambil di skala 1 (clip.scale < 1 menghasilkan gambar rusak di Chromium), lalu perkecil di browser.
    let data
    try {
      const cdp = await this.cdpFor(page)
      ;({ data } = await cdp.send('Page.captureScreenshot', {
        format: 'jpeg', quality: this.config.visionQuality,
        clip: { x: vp.x, y: vp.y, width: vp.w, height: vp.h, scale: 1 },
      }))
    } catch {
      data = (await page.screenshot({ type: 'jpeg', quality: this.config.visionQuality, scale: 'css' })).toString('base64')
    } finally {
      if (marks || grid) await page.evaluate(removeOverlay).catch(() => {})
    }
    // Let the mutation observer settle after refs/overlay cleanup so a fresh screenshot
    // is not rejected immediately because its own bookkeeping was delivered late.
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 0))).catch(() => {})
    const settledState = await this.stableVisualState(page).catch(() => state)
    let width = 0
    let height = 0
    try {
      ;({ data, width, height } = await page.evaluate(resizeJpeg, {
        b64: data, maxWidth: Math.min(this.config.visionMaxWidth, Math.round(vp.w)), quality: this.config.visionQuality / 100,
      }))
    } catch (err) {
      this.log(`screenshot resize failed, sending full size: ${err.message.split('\n')[0]}`)
      const b = Buffer.from(data, 'base64') // baca ukuran dari header JPEG (SOF)
      for (let i = 2; i < b.length - 9;) {
        if (b[i] !== 0xff) { i++; continue }
        const marker = b[i + 1]
        if (marker >= 0xc0 && marker <= 0xc3) { height = b.readUInt16BE(i + 5); width = b.readUInt16BE(i + 7); break }
        i += 2 + b.readUInt16BE(i + 2)
      }
    }
    if (!width || !height) throw new Error('Could not determine the screenshot dimensions for coordinate mapping.')
    const buf = Buffer.from(data, 'base64')
    const path = join(this.screenshotDir, `${stamp}.jpg`)
    writeFileSync(path, buf)
    this.view = {
      page,
      url: page.url(),
      cssWidth: settledState.width,
      cssHeight: settledState.height,
      scrollX: settledState.x,
      scrollY: settledState.y,
      documentToken: settledState.documentToken,
      mutations: settledState.mutations,
      documentWidth: settledState.documentWidth,
      documentHeight: settledState.documentHeight,
      scale: vp.w / width,
      width,
      height,
    }
    this.visualMode = true
    return { path, data: buf.toString('base64'), mediaType: 'image/jpeg', width, height, marked, mapped: true }
  }

  /** Agen sedang bekerja secara visual di tab ini (screenshot/mouse terakhir, bukan snapshot teks). */
  isVisual(page) {
    return Boolean(this.config.vision && this.visualMode && this.view?.page === page)
  }

  async assertViewCurrent(page) {
    if (!this.isVisual(page) || page.isClosed()) {
      throw new Error('Take a helium_screenshot of this tab first; helium_mouse coordinates are relative to the latest screenshot.')
    }
    const view = this.view
    const current = await this.visualState(page).catch(() => null)
    const mismatches = []
    if (!current) mismatches.push('state-unavailable')
    else {
      if (page.url() !== view.url) mismatches.push('url')
      if (current.documentToken !== view.documentToken) mismatches.push('document')
      if (current.mutations !== view.mutations) mismatches.push('mutations')
      if (current.documentWidth !== view.documentWidth) mismatches.push('document-width')
      if (current.documentHeight !== view.documentHeight) mismatches.push('document-height')
      if (Math.abs(current.width - view.cssWidth) > 0.5 || Math.abs(current.height - view.cssHeight) > 0.5) mismatches.push('viewport')
      if (Math.abs(current.x - view.scrollX) > 0.5 || Math.abs(current.y - view.scrollY) > 0.5) mismatches.push('scroll')
    }
    if (mismatches.length) {
      this.invalidateView(page)
      const expected = `${view.cssWidth}×${view.cssHeight} @ ${view.scrollX},${view.scrollY}`
      const actual = current ? `${current.width}×${current.height} @ ${current.x},${current.y}` : 'unavailable'
      throw new Error('The page changed after the latest screenshot; take a fresh helium_screenshot before using helium_mouse.'
        + ` [${mismatches.join(', ')}; expected viewport ${expected}, current ${actual}]`)
    }
  }

  /** Dipanggil index.js kalau DSH memperkecil gambar lagi sebelum dikirim ke model. */
  setImageWidth(width) {
    if (this.view && width > 0 && width !== this.view.width) {
      this.view.scale *= this.view.width / width
      this.view.height = Math.round(this.view.height * width / this.view.width)
      this.view.width = width
    }
  }

  visualText(page, title, img, prefix = '') {
    const lines = [prefix, this.header(page, title)].filter(Boolean)
    if (img.mapped) {
      lines.push(`Screenshot ${img.width}×${img.height} px${img.marked ? `, ${img.marked} numbered boxes = [ref] numbers (use helium_click with ref when possible)` : ''}.`
        + ' For anything without a ref (canvas, WebGL, video, custom widgets) use helium_mouse with x,y in THIS image\'s pixels.')
    }
    lines.push(`Saved: ${img.path}`)
    return lines.join('\n')
  }

  screenshot({ fullPage = false, marks, grid = false, waitMs = 0 } = {}) {
    return this.run(async () => {
      const page = await this.page()
      this.assertNoDialog()
      if (waitMs > 0) await page.waitForTimeout(Math.min(waitMs, 10000))
      const img = await this.capture(page, { fullPage, grid, ...(marks === undefined ? {} : { marks }) })
      const title = await page.title().catch(() => '')
      const notes = this.takeNotes()
      return { text: this.visualText(page, title, img, notes.trim()), url: page.url(), title, path: img.path, image: img }
    })
  }

  /** Aksi mouse di koordinat screenshot terakhir — untuk canvas/WebGL/animasi yang tidak punya elemen. */
  mouse({ action = 'click', x, y, toX, toY, deltaX = 0, deltaY = 0, holdMs = 0, waitMs } = {}) {
    return this.run(async () => {
      const page = await this.page()
      this.assertNoDialog()
      await this.assertViewCurrent(page)
      const { scale, width, height } = this.view
      const toCss = (px, py, label) => {
        if (typeof px !== 'number' || typeof py !== 'number') throw new Error(`${label} needs both x and y.`)
        if (px < 0 || py < 0 || px > width || py > height) throw new Error(`${label} (${px},${py}) is outside the ${width}×${height} screenshot.`)
        return [px * scale, py * scale]
      }
      const m = page.mouse
      let desc
      const run = async () => {
        if (action === 'scroll') {
          const [cx, cy] = x === undefined ? [width * scale / 2, height * scale / 2] : toCss(x, y, 'scroll')
          await m.move(cx, cy)
          await m.wheel(deltaX * scale, (deltaY || 0) * scale)
          desc = `Scrolled by (${deltaX},${deltaY}) at (${x ?? 'center'},${y ?? ''})`
          return
        }
        const [cx, cy] = toCss(x, y, action)
        if (action === 'move') { await m.move(cx, cy, { steps: 8 }); desc = `Moved mouse to (${x},${y})`; return }
        if (action === 'drag') {
          const [tx, ty] = toCss(toX, toY, 'drag target')
          await m.move(cx, cy)
          await m.down()
          await m.move(cx + 3, cy + 3, { steps: 2 })
          await m.move(tx, ty, { steps: 25 })
          if (holdMs) await page.waitForTimeout(Math.min(holdMs, 5000))
          await m.up()
          desc = `Dragged from (${x},${y}) to (${toX},${toY})`
          return
        }
        if (action === 'down') { await m.move(cx, cy); await m.down(); desc = `Mouse down at (${x},${y})`; return }
        if (action === 'up') { await m.move(cx, cy, { steps: 5 }); await m.up(); desc = `Mouse up at (${x},${y})`; return }
        const button = action === 'right_click' ? 'right' : 'left'
        await m.move(cx, cy, { steps: 4 })
        await m.click(cx, cy, { button, clickCount: action === 'double_click' ? 2 : 1, delay: Math.min(holdMs, 5000) })
        desc = `${action.replace('_', '-')} at (${x},${y})`
      }
      const r = await this.guard(run())
      if (r.interrupted) return { text: `${desc ?? action} → the page opened a dialog.\n\n${this.describeDialog()}`, url: page.url(), title: '' }
      await page.waitForTimeout(Math.min(waitMs ?? this.config.mouseWaitMs, 10000)) // beri waktu animasi/transisi
      const target = this.active && !this.active.isClosed() ? this.active : page
      await this.settle(target)
      return this.visualResult(target, `${desc}.`)
    })
  }

  /** Hasil aksi di mode visual: screenshot baru + catatan (tanpa daftar teks panjang). */
  async visualResult(page, message) {
    // gunakan this.active (tab aktif saat ini) bukan parameter page,
    // karena setelah navigasi page lama bisa punya execution context yang sudah hancur
    const activePage = this.active && !this.active.isClosed() ? this.active : page
    if (this.pendingDialog) return { text: `${message}\n\n${this.describeDialog()}`, url: activePage.url(), title: '' }
    this.raiseNavigationError(activePage)
    const img = await this.capture(activePage)
    const title = await activePage.title().catch(() => '')
    const notes = this.takeNotes().trim()
    return { text: this.visualText(activePage, title, img, [message, notes].filter(Boolean).join('\n')), url: activePage.url(), title, path: img.path, image: img }
  }
}

/** Backward-compatible alias: kode lama yang masih impor HeliumSession tetap jalan. */
export { BrowserSession as HeliumSession }
