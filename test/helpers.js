// Helper bersama untuk tes: operasi lintas platform (Windows/macOS/Linux).
import { execSync } from 'node:child_process'
import { platform } from 'node:os'

/** Nama executable browser Chromium yang mungkin dipakai tes. */
const BROWSER_PROCESS_NAMES = [
  'chrome.exe', 'msedge.exe', 'brave.exe', 'helium.exe', 'helium',
  'chrome', 'chromium', 'brave-browser', 'google-chrome', 'google-chrome-stable',
  'microsoft-edge', 'microsoft-edge-stable', 'helium-browser',
]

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

/**
 * Matikan HANYA browser yang dijalankan dengan remote-debugging-port tertentu.
 * Sengaja tidak memakai "killall chrome" — executable Helium bernama chrome.exe,
 * jadi perintah seperti itu akan ikut mematikan browser milik pengguna.
 */
export function killBrowserOnPort(port) {
  try {
    if (platform() === 'win32') {
      const names = BROWSER_PROCESS_NAMES.map((n) => `'${n}'`).join(',')
      execSync(
        `powershell -NoProfile -Command "$names = @(${names}); `
        + `Get-CimInstance Win32_Process | `
        + `Where-Object { $names -contains $_.Name -and $_.CommandLine -like '*remote-debugging-port=${port}*' } | `
        + `ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"`,
        { stdio: 'ignore' },
      )
    } else {
      execSync(`pkill -f "remote-debugging-port=${port}[ ]"`, { stdio: 'ignore' })
    }
  } catch { /* proses sudah mati / tidak ada — abaikan */ }
}

/** Port unik untuk tes (pilih rentang yang tidak dipakai file tes lain). */
export const TEST_PORTS = {
  multiBrowser: 9377,
  installedBrowsers: [9381, 9382, 9383, 9384],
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
