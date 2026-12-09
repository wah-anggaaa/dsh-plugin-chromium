# Contributing to dsh-plugin-chromium

Terima kasih sudah tertarik berkontribusi! Dokumentasi ini menjelaskan cara berkontribusi ke **dsh-plugin-chromium**.

## Cara Berkontribusi

### 1. Melapor Bug
- Buka issue lewat form **Laporan bug** (`.github/ISSUE_TEMPLATE/bug_report.yml`)
- Sertakan:
  - Versi DSH (`dsh --version`)
  - Versi plugin (`dsh plugin --profile web list`)
  - Browser yang dipakai (Helium/Chrome/Edge/Brave) + versinya
  - Langkah reproduksi yang jelas
  - Log error (jika ada)
  - Cuplikan kode/konsol yang relevan

### 2. Meminta Fitur Baru
- Buka issue lewat form **Usulan fitur** (`.github/ISSUE_TEMPLATE/feature_request.yml`)
- Jelaskan use case-nya dan mengapa berguna
- Jika memungkinkan, sertakan desain/sketsa API

### 3. Pull Request
1. Fork repository ini
2. Buat branch baru: `git checkout -b fitur/nama-fitur`
3. Tulis kode + tes yang relevan
4. Jalankan test suite: `npm test` (pastikan semua lulus)
5. Commit dengan pesan jelas: `git commit -m "feat: tambah dukungan X"`
6. Push ke fork Anda
7. Buka Pull Request ke `main`

## Standar Kode

- **ES Modules** (`type: "module"` di package.json)
- **JavaScript syntax check**: jalankan `npm run check` sebelum mengirim perubahan.
- **Node.js ≥ 22.19** (sesuai `engines` di package.json)
- **Test coverage** minimal untuk fitur baru (lihat folder `test/`)

### Menjalankan Tes

```bash
# Install dependensi
npm install

# Cek syntax seluruh entry point dan test unit
npm run check
npm run test:unit

# Jalankan semua tes (sequential; tes browser di-skip bila executable tidak ada)
npm test

# Atau jalankan file tes tertentu
node --test --test-concurrency=1 test/cross-browser.test.js

# Lewati tes yang menyalakan browser terpasang di mesin (perilaku CI)
DSH_TEST_INSTALLED_BROWSERS=0 npm test
```

Tes yang menyalakan browser sungguhan (Helium/Chrome/Edge/Brave) **jalan di mesin Anda** — itu bagian yang tidak bisa digantikan CI, jadi jangan dilewati saat memeriksa perubahan di core browser.

## Arsitektur Plugin

```
index.js           # Entry point DSH plugin
mcp-server.js      # Entry point MCP server (stdio)
lib/
  config.js        # Skema konfigurasi (schemastery)
  session.js       # BrowserSession (core CDP + semua aksi)
  tools.js         # Definisi 17 tool helium_*
  snapshot.js      # Script di halaman (DOM → teks + ref)
  locate.js        # Deteksi & launch browser (Helium/Chrome/Edge/Brave)
scripts/
  start-helium.sh  # Launcher Linux/macOS
  start-helium.ps1 # Launcher Windows
test/
  *.test.js        # Tes end-to-end & unit
```

### Menambah Tool Baru

1. Tambah method di class `BrowserSession` (`lib/session.js`)
2. Tambah spec di `createToolSpecs()` (`lib/tools.js`)
3. Tool otomatis tersedia di **DSH plugin** DAN **MCP server**
4. Output object **wajib** deklarasi `additionalProperties: true` (dsh-tools 0.2.x)

## Proses Release

Rilis otomatis lewat GitHub Actions (`.github/workflows/release.yml`).

1. Naikkan versi di `package.json` (semver) dan catat perubahan di `CHANGELOG.md`
2. `npm test` sampai lulus
3. Commit, lalu buat dan push tag: `git tag v0.x.y && git push origin v0.x.y`
4. Workflow **Release** langsung jalan: tes → cek versi `package.json` = tag → `npm publish --access public --provenance` → GitHub Release
5. Verifikasi versi di registry: `npm view dsh-plugin-chromium version`

### Kredensial yang perlu disiapkan sekali

Pilih salah satu (workflow mendeteksi otomatis):

| Jalur | Cara menyiapkan |
|---|---|
| **Trusted publishing (OIDC)** — disarankan | npmjs.com → halaman paket → *Settings* → *Trusted publishing* → tambahkan repo `wah-anggaaa/dsh-plugin-chromium` dan workflow `release.yml`. Tidak perlu secret sama sekali |
| **Token** | Buat granular access token dengan izin package **read and write**, lalu simpan sebagai secret repo `NPM_TOKEN`. Token harus dapat melakukan publish tanpa prompt interaktif jika akun memakai 2FA. |

Token tidak boleh dimasukkan ke source code, workflow YAML, `.npmrc` yang di-commit, atau chat. Jika npm menolak publish karena 2FA, buat ulang token automation dengan izin publish/2FA yang sesuai kebijakan npm.

Uji alur tanpa menyentuh npm: **Actions → Release → Run workflow** dengan `dry_run` = true.

## Pertanyaan?

Buka [Discussion](https://github.com/wahanggaaa-code/dsh-plugin-chromium/discussions) atau buka issue.
Untuk celah keamanan, pakai [pelaporan privat](https://github.com/wahanggaaa-code/dsh-plugin-chromium/security/advisories/new) — jangan issue publik.
