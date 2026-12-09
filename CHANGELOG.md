# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.1] - 2026-12-09

### Added
- **Rilis otomatis** (`.github/workflows/release.yml`): push tag `v*` → tes → `npm publish --access public --provenance` → GitHub Release, mendukung trusted publishing (OIDC) atau secret `NPM_TOKEN`
- `npm test` kini bisa melewati tes browser-terpasang lewat `DSH_TEST_INSTALLED_BROWSERS=0` (dipakai CI)

### Changed
- `README.md`: samakan syarat versi Node.js (`≥ 22.19.0`) dengan `engines` di `package.json` dan hapus keharusan `pnpm`
- Hapus `pnpm-lock.yaml` agar hanya memakai satu lockfile (`package-lock.json`) sesuai workflow CI/rilis (`npm ci`)
- Added cross-platform browser candidate lookup tests, DSH attachment/lifecycle unit tests, and MCP approval-preview tests

### Fixed
- Enforced `blockedDomains` for browser navigations, redirects, popups, and trailing-dot hostnames
- Prevented `extraArgs` from overriding CDP bind address, port, or browser profile flags
- Invalidated stale visual coordinates after navigation, scrolling, full-page screenshots, and document mutations
- Preserved agent-tab ownership across CDP reconnects using a page marker
- Made download failures observable and guarded download filenames
- Made MCP boolean environment parsing strict and exposed the remaining visual/action timeout options
- Added PID/process-group cleanup for browser processes launched by tests and documentation scripts
- `lib/locate.js` (macOS): kandidat di `~/Applications` kini menunjuk ke dalam bundle `.app` (`~/Applications/<App>.app/Contents/MacOS/<Executable>`), bukan binary lepas `~/Applications/<Executable>`
- `lib/locate.js` (Windows/Linux): pencarian Edge lewat `PATH` di Windows kini memakai `msedge.exe` (bukan `edge.exe`), serta mendukung nama binary standar Linux (`google-chrome`, `microsoft-edge`) di `PATH`

### Security
- `helium_upload`, `helium_dialog`, and `helium_tabs` close actions now require approval by default alongside `helium_evaluate`
- Approval previews explicitly mark omitted code or argument content

### Planned
- Firefox/Safari support via Marionette/WebKit protocols
- Plugin detail page (icon, screenshots, locale)

## [0.1.0] - 2026-12-01

### Added
- **Multi-browser support**: kontrol Helium, Chrome, Edge, Brave via `browserType` config
- **17 tool browser** untuk DSH: `helium_open`, `helium_snapshot`, `helium_click`, `helium_type`, `helium_press`, `helium_scroll`, `helium_history`, `helium_read`, `helium_wait`, `helium_tabs`, `helium_screenshot`, `helium_hover`, `helium_drag`, `helium_dialog`, `helium_upload`, `helium_downloads`, `helium_evaluate`
- **Mode visual** (`vision: true`): screenshot sebagai gambar ke model + `helium_mouse` untuk klik koordinat (canvas/WebGL/video)
- **MCP server** (stdio) dengan tool yang sama untuk Claude Desktop, Cursor, VS Code, LM Studio, Codex
- **Kendali penuh**: dialog (confirm/prompt/alert), hover, drag-drop, upload (input+picker), download, evaluate JS
- **Keamanan**: profil terpisah per browser, tab user dilindungi, folder upload terbatas, `requireApproval` untuk tool sensitif
- **Auto-launch** browser dengan flag anti-throttling (background tetap aktif)
- **Backward-compat**: `HeliumSession` alias, `heliumPath` → `browserPath`, legacy `findHelium`/`launchHelium`
- **CI**: GitHub Actions menjalankan `npm test` (Node 22 & 24) untuk setiap push ke `main` dan pull request
- **Template kontribusi**: form issue laporan bug & usulan fitur, template pull request
- **Dokumentasi**: screenshot README untuk mode teks dan mode visual, bisa dibuat ulang lewat `scripts/readme-shot.mjs`

### Changed
- Refactor `HeliumSession` → `BrowserSession` (multi-browser core)
- Config: `browserType` (helium/chrome/edge/brave), `browserPath` (eksplisit), `heliumPath` deprecated
- MCP env: `HELIUM_BROWSER_TYPE`, `HELIUM_BROWSER_PATH` (legacy `HELIUM_PATH` masih diterima)
- **Package renamed**: `dsh-plugin-helium` → `dsh-plugin-chromium`
- **Binary renamed**: `helium-mcp` → `chromium-mcp`

### Fixed
- `visualResult` gunakan `this.active` bukan parameter `page` (mencegah execution context destroyed saat navigasi)
- `downloadsList` tunggu event download muncul baru menunggu selesai
- Tab close fallback ke tab agen lain agar tidak landing di halaman kosong

### Security
- `allowRemoteCdp` default `false` (tolak non-loopback CDP)
- `blockedDomains` untuk larang situs sensitif
- `extraUploadDirs` batasi folder upload
- `requireApproval` default `[helium_evaluate, helium_upload, helium_dialog, helium_tabs]` (tabs meminta izin khusus saat `action=close`)
