// Mencari executable browser dan menyalakannya dengan port CDP (remote debugging).
// Mendukung browser berbasis Chromium: Helium, Chrome, Edge, Brave.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { homedir, platform } from 'node:os'
import { delimiter, join } from 'node:path'

export const BROWSER_TYPES = ['helium', 'chrome', 'edge', 'brave']

/** Nama folder profil default per browser (digunakan saat auto-launch). */
export function defaultUserDataDir(browserType, env = process.env) {
  const home = homedir()
  switch (browserType) {
    case 'chrome': return join(home, '.dsh-chrome-profile')
    case 'edge': return join(home, '.dsh-edge-profile')
    case 'brave': return join(home, '.dsh-brave-profile')
    case 'helium':
    default: return join(home, '.dsh-helium-profile')
  }
}

/** Lokasi umum executable per browser & sistem operasi. */
export function browserCandidates(browserType, os = platform(), env = process.env) {
  const home = homedir()
  const local = os === 'win32' ? (env.LOCALAPPDATA ?? join(home, 'AppData', 'Local')) : home
  const programFiles = os === 'win32' ? (env.PROGRAMFILES ?? 'C:\\Program Files') : ''
  const programFilesX86 = os === 'win32' ? (env['PROGRAMFILES(X86)'] ?? 'C:\\Program Files (x86)') : ''

  const fromPath = (env.PATH ?? '').split(delimiter).filter(Boolean)
    .flatMap((dir) => {
      const exes = os === 'win32'
        ? [join(dir, `${browserType}.exe`), join(dir, `${browserType}-browser.exe`)]
        : [join(dir, browserType), join(dir, `${browserType}-browser`)]
      return exes
    })

  if (os === 'darwin') {
    const appMap = {
      helium: '/Applications/Helium.app/Contents/MacOS/Helium',
      chrome: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      edge: '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      brave: '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    }
    return [
      appMap[browserType],
      join(home, 'Applications', `${appMap[browserType].split('/').pop()}`),
      ...fromPath,
    ]
  }
  if (os === 'win32') {
    const winMap = {
      helium: [
        join(local, 'imput', 'Helium', 'Application', 'chrome.exe'),
        join(programFiles, 'imput', 'Helium', 'Application', 'chrome.exe'),
      ],
      chrome: [
        join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        join(programFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        join(programFilesX86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      ],
      edge: [
        join(local, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        join(programFiles, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        join(programFilesX86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      ],
      brave: [
        join(local, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
        join(programFiles, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
        join(programFilesX86, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
      ],
    }
    return [...winMap[browserType], ...fromPath]
  }
  // Linux
  const linuxMap = {
    helium: [...fromPath, '/usr/bin/helium', '/opt/helium/helium', join(home, '.local/bin/helium'), join(home, '.local/opt/helium/helium'), join(home, 'Applications/Helium.AppImage')],
    chrome: [...fromPath, '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'],
    edge: [...fromPath, '/usr/bin/microsoft-edge', '/usr/bin/microsoft-edge-stable'],
    brave: [...fromPath, '/usr/bin/brave-browser', '/usr/bin/brave-browser-stable'],
  }
  return linuxMap[browserType] ?? linuxMap.helium
}

/** Backward-compatible alias: cari executable Helium. */
export function heliumCandidates(os = platform(), env = process.env) {
  return browserCandidates('helium', os, env)
}

/** Cari executable browser. Jika explicitPath diberikan, gunakan itu. */
export function findBrowser(explicitPath, browserType = 'helium') {
  if (explicitPath) {
    if (!existsSync(explicitPath)) throw new Error(`Browser not found at path: ${explicitPath}`)
    return explicitPath
  }
  const found = browserCandidates(browserType).find((p) => existsSync(p))
  if (!found) {
    throw new Error(
      `${browserType} executable not found. Set "browserPath" (or "heliumPath") in the plugin config, `
      + `or start ${browserType} yourself with --remote-debugging-port.`,
    )
  }
  return found
}

/** Backward-compatible alias: cari Helium. */
export function findHelium(explicitPath) {
  return findBrowser(explicitPath, 'helium')
}

/** Cek apakah endpoint CDP hidup. Mengembalikan info versi atau null. */
export async function probeCdp(cdpUrl, timeoutMs = 1500) {
  try {
    const res = await fetch(new URL('/json/version', cdpUrl), { signal: AbortSignal.timeout(timeoutMs) })
    if (!res.ok) return null
    return await res.json()
  } catch {
    return null
  }
}

export function isLoopback(cdpUrl) {
  const host = new URL(cdpUrl).hostname
  return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]'
}

/**
 * Nyalakan browser (terlepas dari proses DSH, jadi tetap hidup saat DSH ditutup)
 * lalu tunggu sampai port CDP siap.
 */
export async function launchBrowser({
  executable, cdpUrl, userDataDir, extraArgs = [], browserType = 'helium', timeoutMs = 20000,
}) {
  const port = new URL(cdpUrl).port || '9222'
  mkdirSync(userDataDir, { recursive: true })
  const args = [
    `--remote-debugging-port=${port}`,
    '--remote-debugging-address=127.0.0.1',
    `--user-data-dir=${userDataDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    ...extraArgs,
  ]
  const child = spawn(executable, args, { detached: true, stdio: 'ignore' })
  child.on('error', () => {})
  child.unref()

  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const info = await probeCdp(cdpUrl, 1000)
    if (info) return info
    await new Promise((r) => setTimeout(r, 400))
  }
  throw new Error(`${browserType} started but CDP did not answer on ${cdpUrl} within ${timeoutMs / 1000}s.`)
}

/** Backward-compatible alias: nyalakan Helium. */
export async function launchHelium({ executable, cdpUrl, userDataDir, extraArgs = [], timeoutMs = 20000 }) {
  return launchBrowser({ executable, cdpUrl, userDataDir, extraArgs, browserType: 'helium', timeoutMs })
}
