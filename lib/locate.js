// Mencari executable browser dan menyalakannya dengan port CDP (remote debugging).
// Mendukung browser berbasis Chromium: Helium, Chrome, Edge, Brave.
import { spawn } from 'node:child_process'
import { accessSync, constants, mkdirSync, statSync } from 'node:fs'
import { homedir, platform } from 'node:os'
import { join, posix, win32 } from 'node:path'

export const BROWSER_TYPES = ['helium', 'chrome', 'edge', 'brave']

const WIN_EXE = {
  helium: 'helium.exe',
  chrome: 'chrome.exe',
  edge: 'msedge.exe',
  brave: 'brave.exe',
}

const UNIX_PATH_EXES = {
  helium: ['helium', 'helium-browser'],
  chrome: ['google-chrome', 'google-chrome-stable', 'chrome', 'chrome-browser'],
  edge: ['microsoft-edge', 'microsoft-edge-stable', 'edge', 'edge-browser'],
  brave: ['brave-browser', 'brave-browser-stable', 'brave'],
}

const RESERVED_LAUNCH_FLAGS = [
  /^--remote-debugging-address(?:=|$)/i,
  /^--remote-debugging-port(?:=|$)/i,
  /^--user-data-dir(?:=|$)/i,
]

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
  const p = os === 'win32' ? win32 : posix
  const home = (os === 'win32' ? env.USERPROFILE : env.HOME) || homedir()
  const local = os === 'win32' ? (env.LOCALAPPDATA || p.join(home, 'AppData', 'Local')) : home
  const programFiles = os === 'win32' ? (env.PROGRAMFILES || 'C:\\Program Files') : ''
  const programFilesX86 = os === 'win32' ? (env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)') : ''

  const fromPath = (env.PATH ?? '').split(p.delimiter).filter(Boolean)
    .flatMap((dir) => {
      if (os === 'win32') {
        return [p.join(dir, WIN_EXE[browserType] ?? `${browserType}.exe`), p.join(dir, `${browserType}-browser.exe`)]
      }
      const names = UNIX_PATH_EXES[browserType] ?? [browserType, `${browserType}-browser`]
      return names.map((name) => p.join(dir, name))
    })

  if (os === 'darwin') {
    const appMap = {
      helium: '/Applications/Helium.app/Contents/MacOS/Helium',
      chrome: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      edge: '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      brave: '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    }
    const appPath = appMap[browserType] ?? appMap.helium
    return [
      appPath,
      p.join(home, appPath.slice(1)),
      ...fromPath,
    ]
  }
  if (os === 'win32') {
    const winMap = {
      helium: [
        p.join(local, 'imput', 'Helium', 'Application', 'chrome.exe'),
        p.join(programFiles, 'imput', 'Helium', 'Application', 'chrome.exe'),
      ],
      chrome: [
        p.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        p.join(programFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        p.join(programFilesX86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      ],
      edge: [
        p.join(local, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        p.join(programFiles, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        p.join(programFilesX86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      ],
      brave: [
        p.join(local, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
        p.join(programFiles, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
        p.join(programFilesX86, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
      ],
    }
    return [...(winMap[browserType] ?? winMap.helium), ...fromPath]
  }
  // Linux
  const linuxMap = {
    helium: [...fromPath, '/usr/bin/helium', '/opt/helium/helium', p.join(home, '.local/bin/helium'), p.join(home, '.local/opt/helium/helium'), p.join(home, 'Applications/Helium.AppImage')],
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

/** Validasi agar opsi tambahan tidak dapat mengganti parameter keamanan CDP. */
export function validateExtraArgs(extraArgs = []) {
  const conflicts = extraArgs.filter((arg) => RESERVED_LAUNCH_FLAGS.some((pattern) => pattern.test(String(arg).trim())))
  if (conflicts.length) {
    throw new Error(`extraArgs cannot override security-sensitive browser flags: ${conflicts.join(', ')}`)
  }
  return extraArgs
}

/** Apakah path menunjuk ke executable browser yang dapat dijalankan? */
function isExecutable(path) {
  try {
    if (!statSync(path).isFile()) return false
    if (platform() !== 'win32') accessSync(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

/** Cari executable browser. Jika explicitPath diberikan, gunakan itu. */
export function findBrowser(explicitPath, browserType = 'helium') {
  if (explicitPath) {
    if (!isExecutable(explicitPath)) throw new Error(`Browser not found at path: ${explicitPath} (missing or not executable)`)
    return explicitPath
  }
  const found = browserCandidates(browserType).find((p) => isExecutable(p))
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
  executable, cdpUrl, userDataDir, extraArgs = [], browserType = 'helium', timeoutMs = 20000, onSpawn,
}) {
  validateExtraArgs(extraArgs)
  const port = new URL(cdpUrl).port || '9222'
  mkdirSync(userDataDir, { recursive: true })
  const args = [
    ...extraArgs,
    `--remote-debugging-port=${port}`,
    '--remote-debugging-address=127.0.0.1',
    `--user-data-dir=${userDataDir}`,
    '--no-first-run',
    '--no-default-browser-check',
  ]
  const child = spawn(executable, args, { detached: true, stdio: 'ignore' })
  if (typeof onSpawn === 'function') onSpawn(child)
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
export async function launchHelium({ executable, cdpUrl, userDataDir, extraArgs = [], timeoutMs = 20000, onSpawn }) {
  return launchBrowser({ executable, cdpUrl, userDataDir, extraArgs, browserType: 'helium', timeoutMs, onSpawn })
}
