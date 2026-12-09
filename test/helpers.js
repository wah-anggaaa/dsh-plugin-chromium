// Helper bersama untuk tes: operasi lintas platform (Windows/macOS/Linux).
import { accessSync, constants, statSync } from 'node:fs'
import { execSync } from 'node:child_process'
import { platform } from 'node:os'
import { freePort, killBrowserOnPort, killBrowserProcess } from '../scripts/process-helpers.mjs'

/** Baca argumen baris perintah semua proses yang sedang berjalan (lintas platform). */
export function processCommandLines() {
  if (platform() === 'win32') {
    const out = execSync(
      'powershell -NoProfile -Command "Get-CimInstance Win32_Process | Select-Object -ExpandProperty CommandLine"',
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    )
    return out.split('\n')
  }
  return execSync('ps -eo args', { encoding: 'utf8' }).split('\n')
}

export { freePort, killBrowserOnPort, killBrowserProcess }

export function browserExecutableAvailable(path) {
  try {
    if (!statSync(path).isFile()) return false
    if (platform() !== 'win32') accessSync(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

/**
 * Tes yang menyalakan browser yang benar-benar terpasang di mesin (Helium/Chrome/Edge/Brave).
 * Set `DSH_TEST_INSTALLED_BROWSERS=0` untuk melewatinya — dipakai CI, karena image runner
 * membawa Edge preinstall yang port CDP-nya tidak selalu hidup di dalam container.
 * Di mesin pengembang biarkan menyala: tes ini yang memvalidasi browser sungguhan.
 */
export const testInstalledBrowsers = !['0', 'false', 'off'].includes(
  String(process.env.DSH_TEST_INSTALLED_BROWSERS ?? '').toLowerCase(),
)
