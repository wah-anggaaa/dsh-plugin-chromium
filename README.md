# dsh-plugin-chromium

[![npm version](https://img.shields.io/npm/v/dsh-plugin-chromium.svg)](https://www.npmjs.com/package/dsh-plugin-chromium)
[![CI](https://github.com/wahanggaaa-code/dsh-plugin-chromium/actions/workflows/ci.yml/badge.svg)](https://github.com/wahanggaaa-code/dsh-plugin-chromium/actions/workflows/ci.yml)
[![npm downloads](https://img.shields.io/npm/dm/dsh-plugin-chromium.svg)](https://www.npmjs.com/package/dsh-plugin-chromium)
[![license](https://img.shields.io/npm/l/dsh-plugin-chromium.svg)](LICENSE)
[![node](https://img.shields.io/node/v/dsh-plugin-chromium.svg)](package.json)
[![DSH](https://img.shields.io/badge/DSH-0.2.2--rc.5-blue)](https://github.com/deepseek-ai/dsh)

Agen browser pribadi untuk **browser berbasis Chromium milik Anda** — **Helium, Google Chrome, Microsoft Edge, atau Brave** (pilih lewat `browserType`). AI bisa membuka situs, membaca isi halaman, klik, mengetik, mengisi form, dan pindah tab memakai browser Anda sendiri. Login dan cookie yang tersimpan di browser itu ikut terpakai.

Satu kode inti tersedia dalam **dua bentuk**:

| Bentuk | Untuk | File |
|---|---|---|
| **Plugin DSH** | DeepSeek Harness | `index.js` |
| **MCP server** | Claude Desktop, Claude Code, Cursor, VS Code, LM Studio, Codex, dan aplikasi lain yang mendukung MCP | `mcp-server.js` |

Keduanya memakai `lib/` yang sama, jadi 17 tool (18 dengan mode visual), konfigurasi, dan perilakunya identik.

<p align="center">
  <img src="docs/screenshot-snapshot.png" width="880" alt="Halaman toko yang seluruh elemennya diberi kotak dan nomor ref">
</p>

<p align="center"><sub>
Tampilan nyata dari <code>helium_screenshot</code>: setiap elemen yang bisa disentuh diberi nomor, jadi AI cukup memanggil
<code>helium_click {ref: 9}</code> untuk menekan "Tambah ke keranjang".
Gambar ini dibuat ulang oleh <code>scripts/readme-shot.mjs</code> di atas <code>docs/demo-page.html</code>.
</sub></p>

**Mode kendali penuh** sudah aktif secara default:
- AI bisa menjawab popup `confirm`/`prompt`, hover, drag-and-drop, upload, dan download.
- AI juga bisa menjalankan JavaScript, tetapi **hanya dengan izin Anda setiap kali**.

**Mode visual** (`vision: true`) untuk model yang bisa membaca gambar: AI benar-benar *melihat* halaman, dan bisa klik, drag, atau scroll di koordinat mana pun. Mode ini cocok untuk situs animasi, WebGL/3D, canvas, dan video (lihat bagian 5b).

```
Anda: "Buka tokopedia, cari keyboard mekanikal di bawah 500rb, rangkum 5 teratas"
  │
  ▼
DeepSeek (model) ──memanggil tool──▶ dsh-plugin-chromium ──CDP (127.0.0.1:9222)──▶ browser Chromium
  ▲                                         │
  └──── daftar elemen bernomor + teks ◀─────┘
```

Helium, Chrome, Edge, dan Brave sama-sama berbasis Chromium dan berbicara lewat **Chrome DevTools Protocol**, jadi plugin ini mengendalikan semuanya dengan `playwright-core`. Model tidak perlu kemampuan vision. Setiap halaman diubah menjadi teks seperti ini:

```
Tab #2 · Quotes to Scrape
URL: https://quotes.toscrape.com/login
--- Interactive elements (7 of 7) ---
[3] input:text "Username"
[4] input:password "password"
[5] button "Login"
```

Lalu model cukup memanggil `helium_type {ref: 3, text: "budi"}` atau `helium_click {ref: 5}`.

---

## 1. Persiapan

| Kebutuhan | Versi |
|---|---|
| Node.js | ≥ 22.19.0 (sesuai `engines` di `package.json`; DSH 0.2.2 sendiri menyarankan ≥ 24.9) |
| DeepSeek Harness | `npm i -g @deepseek-ai/dsh` (sudah diuji dengan **0.2.2-rc.5**) |
| Browser (pilih satu) | **Helium** — [helium.computer](https://helium.computer) · **Chrome** · **Edge** · **Brave** (semua berbasis Chromium dan mendukung CDP) |

Kalau hanya memakai **versi MCP**, cukup Node.js ≥ 22.19.0 dan salah satu browser di atas — DSH tidak diperlukan.

## 2. Instal plugin

```bash
cd dsh-plugin-chromium
npm install                                   # pasang playwright-core dll.
dsh plugin --profile web add "$(pwd)"         # daftarkan ke profil "web"
dsh --profile web --dump-config | grep -A2 helium-browser   # pastikan sudah masuk
```

Perintah `add` dengan path lokal membuat *link*. Kalau Anda mengubah kode, cukup restart DSH tanpa perlu instal ulang.
Kalau Anda juga memakai profil lain (misalnya `tui` atau `headless`), ulangi perintah `add` dengan `--profile` yang sesuai.

Atau pasang dari npm (tanpa clone):
```bash
dsh plugin --profile web add dsh-plugin-chromium
```

## 3. Jalankan

```bash
dsh web
```

Selesai. Saat AI pertama kali memanggil tool browser, plugin akan **menyalakan browser pilihan Anda otomatis** (default Helium) dengan profil khusus agen di `~/.dsh-<browser>-profile` (mis. `~/.dsh-helium-profile`, `~/.dsh-chrome-profile`). Pilih browser lewat `browserType` di konfigurasi (lihat bagian 4).

Contoh perintah di chat:
- *"Buka detik.com dan rangkum 3 berita teratas."*
- *"Cek harga Samsung A55 di 3 marketplace, buat tabel perbandingan."*
- *"Buka Gmail saya dan sebutkan 5 email terakhir yang belum dibaca."* (login dulu, lihat bagian berikut)

### Kenapa memakai profil khusus agen?
- **Batasan Chromium:** sejak Chromium 136, port debugging tidak boleh dibuka pada profil default. Batasan ini berlaku di semua browser Chromium (Helium, Chrome, Edge, Brave), jadi agen memakai profil terpisah.
- **Lebih aman:** agen tidak otomatis memegang semua akun Anda.
- **Login sekali saja:** saat jendela Helium agen terbuka, login manual ke situs yang Anda ingin agen akses. Sesi tersimpan untuk pemakaian berikutnya.

### Tetap bisa dipakai saat di-minimize
Helium agen dinyalakan dengan flag berikut, supaya halaman tidak "ditidurkan" saat jendelanya di belakang atau di-minimize:
- `--disable-background-timer-throttling`
- `--disable-renderer-backgrounding`
- `--disable-backgrounding-occluded-windows`

Anda bebas browsing di jendela lain sambil agen bekerja. Untuk mematikannya, set `keepActiveInBackground: false`.

> Flag ini hanya berlaku saat Helium **dinyalakan** oleh plugin atau script di bawah. Kalau jendela Helium agen sudah terbuka dari sebelumnya, tutup dulu lalu biarkan plugin menyalakannya ulang.

Kalau lebih suka menyalakan Helium sendiri (flag di atas sudah termasuk):
```bash
./scripts/start-helium.sh                                   # Linux / macOS
powershell -ExecutionPolicy Bypass -File scripts\start-helium.ps1   # Windows
```

## 4. Konfigurasi (opsional)

Edit file patch milik profil, misalnya `~/.dsh/profiles/web/cordis.patch.yml`:

```yaml
- id: helium-browser
  config:
    browserType: helium        # helium | chrome | edge | brave (default: helium)
    browserPath: /home/budi/Applications/Helium.AppImage   # kalau tidak terdeteksi otomatis (opsional)
    blockedDomains: [klikbca.com, bri.co.id]              # situs yang TIDAK BOLEH dibuka agen
    maxTextChars: 4000
    workDir: ~/HeliumAgent                                # folder kerja: upload dari sini
    extraUploadDirs: [~/Dokumen/Lamaran]                  # folder tambahan untuk upload
    requireApproval: [helium_evaluate, helium_upload, helium_dialog, helium_tabs] # tabs meminta izin saat action=close
    allowCloseUserTabs: true                              # agen boleh menutup tab Anda juga
```

> Blok `config` **menggantikan seluruh** konfigurasi (tidak digabung). Opsi yang tidak Anda tulis akan kembali ke nilai default.

| Opsi | Default | Fungsi |
|---|---|---|
| `cdpUrl` | `http://127.0.0.1:9222` | Alamat DevTools browser |
| `autoLaunch` | `true` | Nyalakan browser otomatis kalau belum jalan |
| `browserType` | `helium` | Browser yang dikontrol: `helium`, `chrome`, `edge`, atau `brave` |
| `browserPath` | *(deteksi otomatis)* | Path executable browser (kosong = auto-detect sesuai `browserType`) |
| `heliumPath` | *(deteksi otomatis)* | **Deprecated** — pakai `browserPath`. Masih didukung: kalau `browserPath` kosong, nilai ini dipakai |
| `userDataDir` | `~/.dsh-<browserType>-profile` | Folder profil browser untuk agen |
| `extraArgs` | `[]` | Flag tambahan untuk Helium |
| `keepActiveInBackground` | `true` | Tambahkan 3 flag anti-throttling saat menyalakan Helium |
| `openInNewTab` | `true` | Agen bekerja di tab sendiri, tidak mengambil alih tab Anda |
| `autoSnapshot` | `true` | Setelah setiap aksi, kirim ulang daftar elemen dan teks (lebih sedikit panggilan, tapi lebih banyak token) |
| `maxElements` | `150` | Batas jumlah elemen per snapshot |
| `maxTextChars` | `4000` | Batas teks halaman per snapshot |
| `actionTimeoutMs` | `8000` | Batas waktu klik/ketik |
| `blockedDomains` | `[]` | Daftar domain yang diblokir |
| `allowCloseUserTabs` | `false` | Izinkan agen menutup tab milik Anda |
| `allowRemoteCdp` | `false` | Izinkan `cdpUrl` selain localhost (**berbahaya**) |
| `workDir` | `~/HeliumAgent` | Folder kerja agen. File yang akan di-upload ditaruh di sini |
| `extraUploadDirs` | `[]` | Folder lain yang boleh dipakai untuk upload |
| `downloadDir` | `<workDir>/downloads` | Lokasi file hasil download |
| `screenshotDir` | `<workDir>/screenshots` | Lokasi screenshot |
| `dialogPolicy` | `ask` | Popup `confirm`/`prompt`: `ask` = AI memutuskan lewat `helium_dialog`; `accept` / `dismiss` = otomatis |
| `allowEvaluate` | `true` | Sediakan tool `helium_evaluate` (jalankan JavaScript). `false` = tool dihilangkan |
| `vision` | `false` | Mode visual: screenshot dikirim ke model sebagai gambar dan `helium_mouse` aktif. **Nyalakan hanya kalau model Anda bisa membaca gambar** |
| `visionMaxWidth` | `1280` | Lebar maksimum screenshot (piksel). Lebih kecil = lebih hemat token, lebih besar = detail lebih tajam |
| `visionQuality` | `80` | Kualitas JPEG screenshot |
| `visionMarks` | `true` | Gambar kotak bernomor `[ref]` di atas elemen yang bisa diklik |
| `mouseWaitMs` | `600` | Jeda setelah aksi mouse sebelum screenshot baru, supaya animasi sempat berjalan |
| `requireApproval` | `[helium_evaluate, helium_upload, helium_dialog, helium_tabs]` | Tool sensitif yang meminta izin; `helium_tabs` meminta izin khusus saat `action=close` |

Lokasi executable yang dideteksi otomatis per `browserType`:
- **Helium**
  - macOS: `/Applications/Helium.app/Contents/MacOS/Helium`, `~/Applications/Helium.app/Contents/MacOS/Helium`
  - Windows: `%LOCALAPPDATA%\imput\Helium\Application\chrome.exe`, `%PROGRAMFILES%\imput\Helium\Application\chrome.exe`, `helium.exe` di PATH
  - Linux: `helium` di PATH, `/usr/bin/helium`, `/opt/helium/helium`, `~/.local/bin/helium`, `~/Applications/Helium.AppImage`
- **Chrome**
  - macOS: `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`, `~/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`
  - Windows: `%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe`, `C:\Program Files\Google\Chrome\Application\chrome.exe`, `chrome.exe` di PATH
  - Linux: `google-chrome` / `google-chrome-stable` di PATH, `/usr/bin/google-chrome`
- **Edge**
  - macOS: `/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge`, `~/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge`
  - Windows: `%LOCALAPPDATA%\Microsoft\Edge\Application\msedge.exe`, `C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`, `msedge.exe` di PATH
  - Linux: `microsoft-edge` di PATH, `/usr/bin/microsoft-edge`
- **Brave**
  - macOS: `/Applications/Brave Browser.app/Contents/MacOS/Brave Browser`, `~/Applications/Brave Browser.app/Contents/MacOS/Brave Browser`
  - Windows: `%LOCALAPPDATA%\BraveSoftware\Brave-Browser\Application\brave.exe`, `brave.exe` di PATH
  - Linux: `brave-browser` di PATH, `/usr/bin/brave-browser`

Kalau tidak terdeteksi, isi `browserPath` dengan path lengkap executable browser Anda.

## 5. Daftar tool untuk AI

| Tool | Fungsi |
|---|---|
| `helium_open` | Buka URL, lalu kembalikan judul, elemen bernomor, dan teks halaman |
| `helium_snapshot` | Baca ulang tab yang sedang aktif |
| `helium_click` | Klik berdasarkan `[ref]` atau teks |
| `helium_type` | Ketik di input/textarea, atau pilih opsi `<select>`; `submit` untuk menekan Enter |
| `helium_press` | Tekan tombol keyboard (`Enter`, `Escape`, `Control+L`, …) |
| `helium_scroll` | Scroll ke bawah, atas, awal, atau akhir halaman |
| `helium_history` | Back, forward, atau reload |
| `helium_read` | Baca teks panjang per bagian (artikel) |
| `helium_wait` | Tunggu sampai teks tertentu muncul, atau tunggu beberapa detik |
| `helium_tabs` | Lihat daftar tab, pindah, buka, atau tutup tab |
| `helium_screenshot` | Simpan screenshot JPEG (atau gambar langsung dalam mode vision/MCP) |
| `helium_hover` | Arahkan mouse ke elemen (membuka menu hover/tooltip) |
| `helium_drag` | Drag-and-drop dari satu elemen ke elemen lain (kanban, slider, daftar yang bisa diurutkan) |
| `helium_dialog` | Jawab popup `confirm`/`prompt`: OK atau Batal, plus isi teks untuk `prompt` |
| `helium_upload` | Upload file dari folder kerja. Bisa ke `<input type=file>`, tombol "Upload", atau file picker yang sudah terbuka |
| `helium_downloads` | Daftar file yang sudah di-download beserta path-nya, dan bisa menunggu download selesai |
| `helium_evaluate` | Jalankan JavaScript di tab aktif. **Wajib izin Anda setiap kali** |

`helium_click` juga mendukung `double` (klik dua kali) dan `button: "right"` (klik kanan). `helium_type` tanpa `ref` akan mengetik ke elemen yang sedang fokus.

## 5b. Mode visual (model yang bisa membaca gambar)

```yaml
- id: helium-browser
  config:
    vision: true
```
Untuk MCP, set env `HELIUM_VISION=true`.

| Tool | Di mode visual |
|---|---|
| `helium_screenshot` | Mengirim **gambar** ke model. Ada kotak bernomor = `[ref]`, dan pilihan `grid: true` untuk menampilkan garis koordinat setiap 100px. `waitMs` menunggu animasi intro selesai dulu |
| `helium_mouse` | `click`, `double_click`, `right_click`, `move` (hover), `drag`, `down`/`up`, dan `scroll` di koordinat **x,y gambar terakhir**. Hasilnya langsung screenshot baru |
| `helium_type` (tanpa ref), `helium_press` | Untuk mengetik atau menekan tombol setelah klik di canvas, game, atau editor. Hasilnya juga berupa screenshot |

<p align="center">
  <img src="docs/screenshot-vision.png" width="880" alt="Screenshot mode visual dengan kotak ref dan grid koordinat setiap 100 piksel">
</p>

<p align="center"><sub>
Dengan <code>grid: true</code> (atau <code>look grid</code> di playground), garis dan label koordinat ditambahkan supaya AI
tahu titik pasti untuk <code>helium_mouse {x, y}</code> — berguna untuk canvas, WebGL, dan video.
</sub></p>

Cara kerjanya:
- **AI memilih sendiri.** Kalau elemennya punya nomor, AI memakai `helium_click {ref}` karena paling tepat. Untuk canvas, WebGL/3D, video, peta, atau slider custom, AI memakai `helium_mouse`.
- **Koordinat otomatis dipetakan.** Screenshot diperkecil ke `visionMaxWidth`. Kalau DSH memperkecilnya lagi untuk model, plugin menyesuaikan pemetaannya. Layar hi-DPI (scaling 125%/150%) juga sudah ditangani.
- **Hemat konteks.** Satu screenshot 1280px kira-kira setara 1.000–1.500 token, tergantung model. Mode teks tetap dipakai untuk membaca isi halaman karena lebih murah.
- **Di DSH,** gambar dikirim lewat penyimpanan lampiran resmi, sama seperti fitur computer-use bawaan. Kalau model yang aktif tidak bisa membaca gambar, plugin memberi tahu dan tidak melampirkannya. Jadi tidak ada error, tapi juga tidak ada gambar.

Batasan:
- Model melihat **satu frame per screenshot**, bukan video. Animasi panjang atau transisi bisa terlewat di antara dua screenshot. Pakai `waitMs`, atau ambil beberapa screenshot.
- Interaksi yang butuh reaksi cepat, seperti game aksi atau objek yang harus "ditangkap", tidak realistis. Setiap langkah butuh beberapa detik untuk berpikir.
- Akurasi klik di koordinat bergantung pada kemampuan visual modelnya. Pakai `grid: true` kalau sering meleset.

### Cara kerja fitur kendali penuh
- **Popup:**
  - `alert` langsung di-OK otomatis dan dilaporkan ke AI.
  - Untuk `confirm`/`prompt`, halaman "membeku" dan snapshot menampilkan `⚠ … is showing a confirm dialog: "Hapus item ini?"`.
  - AI lalu memanggil `helium_dialog`. Aksi lain ditolak sampai popup dijawab, jadi AI tidak akan "lupa".
- **Upload:**
  - Taruh file di `~/HeliumAgent`, lalu bilang *"upload CV.pdf ke form lamaran"*.
  - Dialog "Pilih file" bawaan OS **tidak muncul**. File dipilih langsung oleh agen.
  - File di luar folder yang diizinkan (misalnya `~/.ssh`) **ditolak**. Ini juga berlaku untuk path `../`, symlink, dan `file://`.
- **Download:** semua file masuk ke `~/HeliumAgent/downloads`. Nama yang sama otomatis diberi nomor, misalnya `laporan (1).csv`. AI diberi tahu path-nya.
- **Situs desain/animasi:** teks diambil dari seluruh halaman kalau `<main>`/`<article>` hanya berisi sebagian kecil teks. Elemen yang bisa diklik lewat JavaScript (tanpa `<a>`/`<button>`, dikenali dari kursor tangan) ditandai `(clickable)`.
- **Hover dan drag:** snapshot menandai elemen dengan `(hover/menu)`, `(draggable)`, dan `(drop target)`, supaya AI tahu elemen mana yang bisa di-hover atau di-drag.

Kemampuan yang sudah diuji:
- Membaca **shadow DOM** dan **iframe lintas domain**
- **Password dan nomor kartu disamarkan** (`••••`) sehingga tidak pernah terkirim ke model
- Tab baru dari `target=_blank` otomatis diikuti
- Tab milik Anda tidak bisa ditutup oleh agen

## 6. Versi MCP (untuk aplikasi selain DSH)

Server MCP berjalan lewat **stdio**. Aplikasi klien yang menjalankannya, jadi Anda tidak perlu menyalakan apa pun secara manual.

```bash
cd dsh-plugin-chromium && npm install        # sekali saja
node mcp-server.js --help                  # cek berjalan
```

Di semua contoh berikut, ganti `/path/ke/dsh-plugin-chromium` dengan path absolut folder ini.
Di Windows, tulis backslash dobel di JSON, misalnya `C:\\Users\\budi\\dsh-plugin-chromium\\mcp-server.js`.

**Claude Desktop** (`claude_desktop_config.json`) · **Cursor** (`~/.cursor/mcp.json`) · **LM Studio** (`mcp.json`):
```json
{
  "mcpServers": {
    "helium": {
      "command": "node",
      "args": ["/path/ke/dsh-plugin-chromium/mcp-server.js"],
      "env": { "HELIUM_BLOCKED_DOMAINS": "klikbca.com,bri.co.id" }
    }
  }
}
```

**VS Code** (`.vscode/mcp.json`):
```json
{
  "servers": {
    "helium": { "type": "stdio", "command": "node", "args": ["/path/ke/dsh-plugin-chromium/mcp-server.js"] }
  }
}
```

**Claude Code:**
```bash
claude mcp add helium -e HELIUM_BLOCKED_DOMAINS=klikbca.com -- node /path/ke/dsh-plugin-chromium/mcp-server.js
```

**Codex** (`~/.codex/config.toml`):
```toml
[mcp_servers.helium]
command = "node"
args = ["/path/ke/dsh-plugin-chromium/mcp-server.js"]
```

### Konfigurasi MCP lewat environment variable

| Variabel | Sama dengan opsi |
|---|---|
| `HELIUM_CDP_URL` | `cdpUrl` |
| `HELIUM_BROWSER_TYPE` | `browserType` (`helium` / `chrome` / `edge` / `brave`) |
| `HELIUM_BROWSER_PATH` | `browserPath` |
| `HELIUM_PATH` | `heliumPath` (**deprecated**, pakai `HELIUM_BROWSER_PATH`) |
| `HELIUM_PROFILE` | `userDataDir` |
| `HELIUM_EXTRA_ARGS` | `extraArgs` (dipisah spasi) |
| `HELIUM_BLOCKED_DOMAINS` | `blockedDomains` (dipisah koma) |
| `HELIUM_AUTO_LAUNCH` / `HELIUM_AUTO_SNAPSHOT` / `HELIUM_OPEN_IN_NEW_TAB` | `true` / `false` |
| `HELIUM_MAX_ELEMENTS` / `HELIUM_MAX_TEXT_CHARS` | angka |
| `HELIUM_SCREENSHOT_DIR` | `screenshotDir` |
| `HELIUM_WORK_DIR` / `HELIUM_DOWNLOAD_DIR` | `workDir` / `downloadDir` |
| `HELIUM_UPLOAD_DIRS` | `extraUploadDirs` (dipisah koma) |
| `HELIUM_DIALOG_POLICY` | `dialogPolicy` (`ask` / `accept` / `dismiss`) |
| `HELIUM_ALLOW_EVALUATE` | `allowEvaluate` |
| `HELIUM_REQUIRE_APPROVAL` | `requireApproval` (dipisah koma) |
| `HELIUM_APPROVAL_FALLBACK` | khusus MCP: `client` / `deny` (lihat di bawah) |
| `HELIUM_ALLOW_CLOSE_USER_TABS` / `HELIUM_ALLOW_REMOTE_CDP` | `allowCloseUserTabs` / `allowRemoteCdp` |
| `HELIUM_KEEP_ACTIVE` / `HELIUM_ACTION_TIMEOUT_MS` | `keepActiveInBackground` / `actionTimeoutMs` |
| `HELIUM_VISION` / `HELIUM_VISION_MAX_WIDTH` / `HELIUM_VISION_QUALITY` | `vision` / `visionMaxWidth` / `visionQuality` |
| `HELIUM_VISION_MARKS` / `HELIUM_MOUSE_WAIT_MS` | `visionMarks` / `mouseWaitMs` |
| `HELIUM_CONFIG` | path file JSON berisi opsi apa pun dari tabel di bagian 4 |

### Kelebihan khusus versi MCP
- **Screenshot langsung terlihat:** `helium_screenshot` mengirim gambar langsung ke model (bukan cuma path file), jadi model yang bisa melihat gambar bisa langsung menganalisisnya.
- **Tool annotations:**
  - Tool yang hanya membaca ditandai `readOnlyHint`.
  - `evaluate`, `upload`, `tabs`, dan `dialog` ditandai `destructiveHint`, sehingga klien bisa membedakan mana yang perlu izin.
- **Persetujuan lewat elicitation:** tool di `HELIUM_REQUIRE_APPROVAL` (default `helium_evaluate`, `helium_upload`, `helium_dialog`, dan `helium_tabs` untuk `action=close`) memunculkan dialog *"Izinkan sekali ini?"* di aplikasi klien sebelum dijalankan.
  - Kalau klien belum mendukung elicitation, perilakunya diatur oleh `HELIUM_APPROVAL_FALLBACK`:
    - `client` (default): mengandalkan dialog izin tool bawaan klien. Jangan centang "always allow" untuk `helium_evaluate`.
    - `deny`: tool ditolak.
- **Debugging:** `npx @modelcontextprotocol/inspector node mcp-server.js` membuka UI untuk mencoba setiap tool secara manual.

> **Di DSH, pakai plugin native saja** (bagian 2), jangan diaktifkan bersamaan dengan versi MCP. Plugin native lebih terintegrasi (config profil, logger, lifecycle), dan kalau keduanya aktif, tool-nya akan muncul dobel.

## 7. Coba tanpa AI (playground)

Anda bisa mengendalikan Helium dari terminal persis seperti yang dilakukan AI. Cara ini berguna untuk debugging:

```bash
npm run try
helium> open quotes.toscrape.com/login
helium> type 3 budi
helium> type 4 rahasia !        # "!" = tekan Enter
helium> snap
helium> hover 7                 # buka menu hover
helium> drag 6 9                # drag elemen 6 ke elemen 9
helium> upload 8 cv.pdf         # dari ~/HeliumAgent
helium> ok Budi                 # jawab popup prompt  (cancel = Batal)
helium> dl 10                   # daftar download, tunggu ≤10 detik
helium> eval document.title     # di playground TIDAK ada dialog izin
```

## 8. Tes

```bash
npm run check
npm run test:unit
npm test     # 85 tes: unit, tes browser, kendali penuh, mode visual, MCP, dan lintas-browser
             # tes browser otomatis di-skip bila executable Chromium tidak tersedia
HELIUM_TEST_BIN=/path/ke/helium npm test   # tes langsung dengan Helium Anda
```

Tes browser akan dijalankan bila executable Chromium tersedia; kalau belum ada, test runner memberi status skip dengan pesan yang jelas. Untuk menjalankan coverage browser lokal, pasang browser Playwright (`npx playwright-core install chromium`) atau set `HELIUM_TEST_BIN=/path/ke/browser`.
Folder `test/e2e/` berisi server model palsu untuk menguji alur lengkap di DSH tanpa API key. Gunakan `SCENARIO=evaluate` untuk menguji gerbang izin.

**CI:** GitHub Actions menjalankan `npm test` di Node 22 dan 24 untuk setiap push ke `main` dan setiap pull request (`.github/workflows/ci.yml`). Jalankan tes yang sama di mesin Anda sebelum membuka PR. Butuh gambar README yang baru? `node scripts/readme-shot.mjs`.

Di CI, tes yang menyalakan **browser yang terpasang di mesin** dilewati lewat `DSH_TEST_INSTALLED_BROWSERS=0`: image runner GitHub membawa Edge preinstall yang port CDP-nya tidak selalu hidup di dalam container. Di mesin Anda tes itu tetap jalan, dan di situlah browser sungguhan divalidasi.

**Rilis:** push tag `v*` memicu `.github/workflows/release.yml` — tes, lalu paket di-*stage* ke npm (`npm stage publish`, tanpa perlu OTP di CI) dan GitHub Release dibuat otomatis. Langkah terakhir tetap di tangan Anda: setujui paketnya dengan `npm stage approve <stage-id> --otp=<kode>`. Detail ada di [CONTRIBUTING.md](CONTRIBUTING.md#proses-release).

## 9. Keamanan ⚠️

- Port CDP memberi **akses penuh** ke browser. Plugin menolak alamat selain `127.0.0.1`. Jangan pernah mengekspos port 9222 lewat ngrok, Cloudflare Tunnel, atau `--remote-debugging-address=0.0.0.0`.
- Login ke situs sensitif (bank, email utama) di profil agen hanya kalau memang perlu. Pakai `blockedDomains` untuk situs yang harus dilarang.
- Halaman web bisa berisi **prompt injection**, yaitu teks yang mencoba memerintah AI. Setiap tool sudah memberi instruksi ke model untuk tidak membayar, mengirim pesan, posting, atau menghapus data tanpa konfirmasi Anda. Tetap awasi tindakan penting.
- Folder `~/.dsh-helium-profile` berisi cookie dan token. Jangan di-commit atau dibagikan.
- **`helium_evaluate` = kekuatan penuh.** JavaScript bisa membaca apa pun di halaman, termasuk isi kolom password yang di snapshot disamarkan, dan bisa bertindak atas nama Anda. Karena itu tool ini selalu meminta izin dan preview kode yang panjang diberi penanda truncation:
  - **Di DSH:** memakai gerbang persetujuan resmi (`tools/pre-execute` → `ask`). Muncul dialog izin di web UI/TUI. Kalau tidak ada kanal persetujuan (misalnya `dsh headless`), DSH otomatis **menolak**. Baca dulu kodenya sebelum klik izinkan.
  - **Di MCP:** memakai elicitation (lihat bagian 6).
  - Tidak butuh sama sekali? Set `allowEvaluate: false`.
- **Upload hanya dari folder yang Anda izinkan.** Prompt injection dari halaman web tidak bisa menyuruh agen mengunggah `~/.ssh/id_rsa` atau dokumen pribadi lain. `helium_upload` juga meminta persetujuan secara default.
- **Popup konfirmasi tidak dijawab diam-diam.** Dengan `dialogPolicy: ask`, AI harus memutuskan secara eksplisit; `helium_dialog` meminta persetujuan secara default.
- **Menutup tab Anda** masih dimatikan secara default dan aksi `helium_tabs` dengan `action=close` meminta persetujuan. Aktifkan dengan `allowCloseUserTabs: true` (DSH) atau `HELIUM_ALLOW_CLOSE_USER_TABS=true` (MCP).

## 10. Troubleshooting

| Masalah | Solusi |
|---|---|
| `Browser executable not found` | Isi `browserPath` di konfigurasi (atau `browserType` yang benar) |
| `CDP did not answer` | Ada browser lain yang memakai profil yang sama tanpa port debugging. Tutup jendela browser agen, lalu coba lagi |
| `Unknown or stale ref` | Normal: nomor ref berubah setiap snapshot. Agen akan memanggil `helium_snapshot` lagi |
| Tool tidak muncul di DSH | Cek `dsh --profile web --dump-config`, lalu restart DSH |
| Error peer dependency saat `add` | Tambahkan versi DSH Anda ke `peerDependencies` di `package.json` |
| MCP: tool tidak muncul di klien | Path di `args` harus absolut, dan `npm install` sudah dijalankan. Restart aplikasinya |
| MCP: `node` tidak ditemukan | Isi `command` dengan path lengkap Node, misalnya `/usr/bin/node` atau `C:\\Program Files\\nodejs\\node.exe` |
| Captcha muncul terus | Login atau selesaikan captcha manual di jendela Helium agen. Sesinya tersimpan |
| Agen lambat atau macet saat Helium di-minimize | Tutup jendela Helium agen supaya dinyalakan ulang dengan flag anti-throttling. Kalau Anda menyalakannya manual, pakai `scripts/start-helium.*` |
| `requires approval, but no approval channel is available` | Anda memakai `dsh headless`, yang tidak punya dialog izin. Pakai `dsh web`/TUI, atau hapus tool tersebut dari `requireApproval` |
| `Access to … is not allowed` saat upload | Salin file ke `~/HeliumAgent`, atau tambahkan foldernya ke `extraUploadDirs` |
| `No file input on this page` | Minta agen klik tombol upload-nya dulu, atau berikan `ref` tombol itu ke `helium_upload` |
| Mode visual: `Image not attached: the current model cannot read images` | Ganti ke model yang bisa membaca gambar di DSH, atau set `vision: false` |
| Mode visual: klik di koordinat meleset | Minta AI memakai `grid: true`, atau naikkan `visionMaxWidth`, misalnya ke 1600 |
| Situs drag-and-drop tidak merespons | Agen otomatis mencoba cara kedua (gerakan mouse pelan). Kalau tetap gagal, situs itu mungkin memakai canvas |

## 11. Struktur kode

```
index.js          # entry plugin DSH: registrasi tool (defineTool)
mcp-server.js     # entry MCP server (stdio): tool yang sama lewat protokol MCP
lib/config.js     # skema konfigurasi bersama (termasuk browserType/browserPath)
lib/session.js    # BrowserSession (alias HeliumSession): koneksi CDP, tab, semua aksi, dialog, upload/download
lib/snapshot.js   # script di halaman: nomor elemen, teks, overlay [ref]/grid, perkecil screenshot
lib/tools.js      # definisi 17 tool (nama, deskripsi, parameter)
lib/locate.js     # mencari & menyalakan browser Chromium (Helium/Chrome/Edge/Brave)
scripts/          # start-helium.sh / .ps1, playground try.mjs, generator gambar README
test/             # tes browser, tes MCP, server model palsu (e2e DSH)
docs/             # halaman demo + screenshot yang dipakai README
```

**Menambah tool baru:** buat method di `BrowserSession`, lalu tambahkan `spec('helium_xxx', ...)` di `lib/tools.js`. Tool baru itu otomatis tersedia di plugin DSH **dan** MCP server sekaligus. Output object di dsh-tools 0.2.x **wajib** mendeklarasikan `additionalProperties`.

**Ganti browser:** set `browserType: chrome` (atau `edge` / `brave`) di config DSH, atau env `HELIUM_BROWSER_TYPE=chrome` di MCP. Semua browser harus berbasis Chromium karena plugin memakai Chrome DevTools Protocol (CDP). Firefox dan Safari memakai protokol berbeda dan belum didukung.
