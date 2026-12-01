// Fungsi ini dijalankan DI DALAM halaman (frame.evaluate), jadi harus mandiri:
// tidak boleh memakai variabel/impor dari luar.
//
// Tugasnya: menandai elemen interaktif yang terlihat dengan atribut data-dsh-ref="N",
// lalu mengembalikan daftar berformat teks yang ringkas untuk model.
export function collectInPage({ start, maxElements, maxText, includeText }) {
  const SELECTOR = [
    'a[href]', 'button', 'input:not([type=hidden])', 'textarea', 'select', 'summary', 'label[for]',
    '[role=button]', '[role=link]', '[role=checkbox]', '[role=radio]', '[role=tab]', '[role=menuitem]',
    '[role=option]', '[role=switch]', '[role=combobox]', '[role=textbox]', '[role=searchbox]',
    '[contenteditable=""]', '[contenteditable=true]', '[onclick]', '[tabindex]:not([tabindex="-1"])',
    // target hover & drag-and-drop
    '[aria-haspopup]:not([aria-haspopup=false])', '[onmouseenter]', '[onmouseover]',
    '[draggable=true]', '[ondrop]', '[ondragover]', '[aria-dropeffect]:not([aria-dropeffect=none])',
  ].join(',')

  const found = []
  const seen = new Set()
  const visit = (root) => {
    for (const el of root.querySelectorAll('[data-dsh-ref]')) el.removeAttribute('data-dsh-ref')
    for (const el of root.querySelectorAll(SELECTOR)) {
      if (!seen.has(el)) { seen.add(el); found.push(el) }
    }
    // tembus shadow DOM yang terbuka
    for (const el of root.querySelectorAll('*')) if (el.shadowRoot) visit(el.shadowRoot)
  }
  visit(document)

  // elemen yang bisa diklik lewat event listener JS (tanpa <a>/<button>/onclick), dikenali dari cursor:pointer.
  // Hanya elemen "teratas" yang pointer (bukan anak-anaknya) dan bukan bagian dari elemen yang sudah terdaftar.
  const pointerOnly = new Set()
  {
    const all = document.body ? document.body.getElementsByTagName('*') : []
    const limit = Math.min(all.length, 4000)
    for (let i = 0; i < limit; i++) {
      const el = all[i]
      if (seen.has(el) || el.closest('[data-dsh-skip]')) continue
      if (getComputedStyle(el).cursor !== 'pointer') continue
      const parent = el.parentElement
      if (parent && getComputedStyle(parent).cursor === 'pointer') continue
      let covered = false
      for (let a = parent; a && !covered; a = a.parentElement) if (seen.has(a)) covered = true
      if (covered || el.querySelector('a[href],button,input,select,textarea,[role=button],[role=link]')) continue
      const label = (el.getAttribute('aria-label') || el.innerText || '').trim()
      if (!label || label.length > 80) continue
      const r = el.getBoundingClientRect()
      if (r.width * r.height > innerWidth * innerHeight * 0.3) continue // kontainer besar, bukan tombol
      seen.add(el); found.push(el); pointerOnly.add(el)
    }
  }

  const vw = innerWidth
  const vh = innerHeight
  const visible = []
  for (const el of found) {
    const r = el.getBoundingClientRect()
    if (r.width < 2 || r.height < 2) continue
    const cs = getComputedStyle(el)
    if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) === 0) continue
    if (el.closest('[aria-hidden=true]')) continue
    const inView = r.bottom > 0 && r.right > 0 && r.top < vh && r.left < vw
    visible.push({ el, inView, top: r.top })
  }
  // label yang kontrolnya sudah terdaftar tidak perlu muncul dua kali
  const listed = new Set(visible.map((v) => v.el))
  for (let i = visible.length - 1; i >= 0; i--) {
    const el = visible[i].el
    if (el.tagName === 'LABEL' && el.control && listed.has(el.control)) visible.splice(i, 1)
  }
  // yang terlihat di layar didahulukan, sisanya menyusul (urutan dokumen)
  visible.sort((a, b) => Number(b.inView) - Number(a.inView))

  const clean = (s, n = 80) => {
    const t = String(s ?? '').replace(/\s+/g, ' ').trim()
    return t.length > n ? t.slice(0, n - 1) + '…' : t
  }
  const isSensitive = (el) => {
    const type = (el.getAttribute('type') || '').toLowerCase()
    const ac = (el.getAttribute('autocomplete') || '').toLowerCase()
    const nm = `${el.name || ''} ${el.id || ''}`.toLowerCase()
    return type === 'password' || ac.includes('password') || ac.startsWith('cc-')
      || /\b(cvv|cvc|card.?number|cardnum|pin)\b/.test(nm)
  }
  const roleOf = (el) => {
    const explicit = el.getAttribute('role')
    if (explicit) return explicit
    const tag = el.tagName.toLowerCase()
    const type = (el.getAttribute('type') || 'text').toLowerCase()
    if (tag === 'a') return 'link'
    if (tag === 'button' || ['submit', 'button', 'reset'].includes(type) && tag === 'input') return 'button'
    if (tag === 'select') return 'select'
    if (tag === 'textarea') return 'textarea'
    if (tag === 'input') return ['checkbox', 'radio', 'file', 'range', 'date'].includes(type) ? type : `input:${type}`
    if (el.isContentEditable) return 'editable'
    return tag
  }
  const nameOf = (el) => {
    const by = el.getAttribute('aria-labelledby')
    if (by) {
      const t = by.split(/\s+/).map((id) => document.getElementById(id)?.innerText || '').join(' ')
      if (t.trim()) return t
    }
    return el.getAttribute('aria-label')
      || (el.labels && el.labels[0] && el.labels[0].innerText)
      || (el.tagName === 'INPUT' ? '' : el.innerText)
      || el.getAttribute('placeholder')
      || el.getAttribute('title')
      || el.getAttribute('alt')
      || el.querySelector?.('img[alt]')?.getAttribute('alt')
      || (el.tagName === 'INPUT' && ['submit', 'button'].includes(el.type) ? el.value : '')
      || el.getAttribute('name')
      || imageHint(el)
  }
  const imageHint = (el) => {
    const img = el.tagName === 'IMG' ? el : el.querySelector?.('img, svg, [style*="background-image"]')
    if (!img) return ''
    if (img.tagName === 'IMG') {
      const file = (img.currentSrc || img.src || '').split(/[?#]/)[0].split('/').pop()
      return `(image${file ? `: ${file.slice(0, 40)}` : ''})`
    }
    return img.tagName === 'svg' ? '(icon)' : '(image)'
  }

  const lines = []
  let ref = start
  for (const { el, inView } of visible.slice(0, maxElements)) {
    el.setAttribute('data-dsh-ref', String(ref))
    const role = roleOf(el)
    let line = `[${ref}] ${role} "${clean(nameOf(el))}"`
    if ('value' in el && el.tagName !== 'BUTTON' && !['checkbox', 'radio', 'submit', 'button'].includes(el.type)) {
      const v = el.tagName === 'SELECT' ? el.selectedOptions?.[0]?.text : el.value
      if (v) line += isSensitive(el) ? ' value="••••"' : ` value="${clean(v, 50)}"`
    }
    if (el.tagName === 'SELECT') {
      const opts = [...el.options].slice(0, 12).map((o) => clean(o.text, 30))
      line += ` options=[${opts.join(' | ')}${el.options.length > 12 ? ' | …' : ''}]`
    }
    if (el.checked) line += ' (checked)'
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') line += ' (disabled)'
    if (el.getAttribute('aria-expanded')) line += ` (expanded=${el.getAttribute('aria-expanded')})`
    if (el.getAttribute('aria-haspopup') && el.getAttribute('aria-haspopup') !== 'false' || el.hasAttribute('onmouseenter') || el.hasAttribute('onmouseover')) line += ' (hover/menu)'
    if (el.getAttribute('draggable') === 'true') line += ' (draggable)'
    if (el.hasAttribute('ondrop') || el.hasAttribute('ondragover')) line += ' (drop target)'
    if (role === 'link') {
      const href = el.getAttribute('href') || ''
      if (href && !href.startsWith('javascript:')) line += ` → ${clean(href, 60)}`
    }
    if (pointerOnly.has(el)) line += ' (clickable)'
    if (!inView) line += ' (offscreen)'
    lines.push(line)
    ref++
  }

  let text = ''
  if (includeText) {
    // pakai <main>/<article> hanya kalau memang berisi sebagian besar teks halaman;
    // di banyak situs desain, <article> cuma sebuah kartu kecil dan judul utamanya di luar
    const bodyText = document.body?.innerText || ''
    let best = ''
    for (const el of document.querySelectorAll('main, [role=main], article')) {
      const t = el.innerText || ''
      if (t.length > best.length) best = t
    }
    text = (best.length >= bodyText.length * 0.6 ? best : bodyText).replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim()
    if (text.length > maxText) text = text.slice(0, maxText) + `\n… [truncated, ${text.length - maxText} more chars — use helium_read]`
  }

  // input file sering disembunyikan (display:none) di balik tombol "Upload", jadi dihitung terpisah
  let fileInputs = 0
  const countFiles = (root) => {
    fileInputs += root.querySelectorAll('input[type=file]').length
    for (const el of root.querySelectorAll('*')) if (el.shadowRoot) countFiles(el.shadowRoot)
  }
  countFiles(document)

  const se = document.scrollingElement || document.documentElement
  return {
    fileInputs,
    lines,
    next: ref,
    total: visible.length,
    text,
    scroll: { y: Math.round(se.scrollTop), max: Math.max(0, Math.round(se.scrollHeight - innerHeight)) },
  }
}

// ---------- overlay untuk screenshot mode visual (juga dijalankan DI DALAM halaman) ----------

/**
 * Gambar kotak bernomor di atas setiap elemen ber-ref dan/atau grid koordinat.
 * Label grid memakai koordinat GAMBAR (CSS px × scale), sama dengan yang diterima helium_mouse.
 */
export function drawOverlay({ marks, grid, scale }) {
  document.getElementById('__dsh_overlay')?.remove()
  const host = document.createElement('div')
  host.id = '__dsh_overlay'
  host.setAttribute('aria-hidden', 'true')
  host.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none;contain:strict;'
  const root = host.attachShadow({ mode: 'closed' })
  const vw = innerWidth
  const vh = innerHeight
  const COLORS = ['#ff2d55', '#007aff', '#34c759', '#ff9500', '#af52de', '#00c7be', '#ffcc00', '#5856d6']
  let html = '<style>*{box-sizing:border-box;font:700 12px/1 system-ui,sans-serif}</style>'

  if (grid) {
    const stepImg = 100
    const step = stepImg / scale
    for (let x = step, i = 1; x < vw; x += step, i++) {
      html += `<div style="position:fixed;left:${x}px;top:0;bottom:0;width:0;border-left:1px dashed rgba(255,0,0,.55)"></div>`
      html += `<div style="position:fixed;left:${x + 2}px;top:2px;background:rgba(255,0,0,.8);color:#fff;padding:1px 3px">${i * stepImg}</div>`
    }
    for (let y = step, i = 1; y < vh; y += step, i++) {
      html += `<div style="position:fixed;top:${y}px;left:0;right:0;height:0;border-top:1px dashed rgba(255,0,0,.55)"></div>`
      html += `<div style="position:fixed;top:${y + 2}px;left:2px;background:rgba(255,0,0,.8);color:#fff;padding:1px 3px">${i * stepImg}</div>`
    }
  }

  let count = 0
  if (marks) {
    const els = []
    const walk = (r) => {
      for (const el of r.querySelectorAll('[data-dsh-ref]')) els.push(el)
      for (const el of r.querySelectorAll('*')) if (el.shadowRoot) walk(el.shadowRoot)
    }
    walk(document)
    const used = []
    for (const el of els) {
      const r = el.getBoundingClientRect()
      if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.right < 0 || r.top > vh || r.left > vw) continue
      // lewati elemen yang tertutup elemen lain (menu duplikat tersembunyi, elemen di balik overlay)
      const cx = Math.min(Math.max(r.left + r.width / 2, 0), vw - 1)
      const cy = Math.min(Math.max(r.top + r.height / 2, 0), vh - 1)
      const rootNode = el.getRootNode()
      const top = (rootNode.elementFromPoint ? rootNode : document).elementFromPoint(cx, cy)
      if (top && top !== el && !el.contains(top) && !top.contains(el)) {
        const style = getComputedStyle(top)
        if (style.pointerEvents !== 'none') continue
      }
      if (Number(getComputedStyle(el).opacity) < 0.1) continue
      const ref = el.getAttribute('data-dsh-ref')
      const c = COLORS[Number(ref) % COLORS.length]
      html += `<div style="position:fixed;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;border:2px solid ${c}"></div>`
      // label di pojok kiri atas; geser kalau bertabrakan dengan label lain
      let lx = Math.max(0, r.left)
      let ly = r.top >= 16 ? r.top - 16 : Math.max(0, r.top)
      for (const u of used) if (Math.abs(u[0] - lx) < 24 && Math.abs(u[1] - ly) < 14) lx += 26
      used.push([lx, ly])
      html += `<div style="position:fixed;left:${lx}px;top:${ly}px;background:${c};color:#fff;padding:2px 4px;border-radius:3px">${ref}</div>`
      count++
    }
  }
  root.innerHTML = html
  document.documentElement.appendChild(host)
  return count
}

export function removeOverlay() {
  document.getElementById('__dsh_overlay')?.remove()
}

/**
 * Perkecil screenshot JPEG di dalam browser (OffscreenCanvas) — tanpa dependensi image di Node.
 * Juga menormalkan layar hi-DPI: hasilnya selalu ≤ maxWidth piksel.
 */
export async function resizeJpeg({ b64, maxWidth, quality }) {
  const bin = atob(b64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  const src = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }))
  if (src.width <= maxWidth) {
    const r = { data: b64, width: src.width, height: src.height }
    src.close()
    return r
  }
  const width = maxWidth
  const height = Math.round(src.height * maxWidth / src.width)
  const canvas = new OffscreenCanvas(width, height)
  const g = canvas.getContext('2d')
  g.imageSmoothingEnabled = true
  g.imageSmoothingQuality = 'high'
  g.drawImage(src, 0, 0, width, height)
  src.close()
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality })
  const out = new Uint8Array(await blob.arrayBuffer())
  let s = ''
  for (let i = 0; i < out.length; i += 0x8000) s += String.fromCharCode.apply(null, out.subarray(i, i + 0x8000))
  return { data: btoa(s), width, height }
}
