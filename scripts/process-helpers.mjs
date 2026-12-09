// Helpers for short-lived browser processes started by tests and documentation scripts.
// Cleanup prefers the PID/process group returned by spawn; the CDP-port fallback is scoped too.
import { execSync } from 'node:child_process'
import { createServer } from 'node:net'
import { platform } from 'node:os'

const BROWSER_PROCESS_NAMES = [
  'chrome.exe', 'msedge.exe', 'brave.exe', 'helium.exe', 'helium',
  'chrome', 'chromium', 'brave-browser', 'google-chrome', 'google-chrome-stable',
  'microsoft-edge', 'microsoft-edge-stable', 'helium-browser',
]

/** Allocate an ephemeral loopback port, then release it for the browser launcher. */
export function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port
      server.close((err) => err ? reject(err) : resolve(port))
    })
  })
}

/** Stop a detached browser process group by the PID returned by spawn(). */
export function killBrowserProcess(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return
  try {
    if (platform() === 'win32') {
      execSync(`taskkill /PID ${pid} /T /F`, { stdio: 'ignore' })
    } else {
      process.kill(-pid, 'SIGTERM')
    }
  } catch {
    // The browser may already have exited.
  }
}

/**
 * Stop only a Chromium process whose command line contains this CDP port.
 * This intentionally avoids broad commands such as "killall chrome".
 */
export function killBrowserOnPort(port) {
  if (!port) return
  try {
    if (platform() === 'win32') {
      const names = BROWSER_PROCESS_NAMES.map((name) => `'${name}'`).join(',')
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
  } catch {
    // The browser may already have exited, or no matching process may exist.
  }
}
