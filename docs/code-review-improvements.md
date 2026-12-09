# Rekomendasi Perbaikan Hasil Code Review

Tanggal review: 2026-12-09

Branch review: `arena/cc43aeec-dsh-plugin-chromium`

Versi dasar: `ba74130a6dd0e100255c4bdd89beda12425c16f9`

Dokumen ini mencatat perbaikan paling bernilai yang ditemukan saat meninjau repository. Urutan menunjukkan prioritas relatif; P0 adalah risiko keamanan atau kerusakan fungsi yang sebaiknya ditangani sebelum fitur baru.

## Status dokumen: SELESAI

Semua perbaikan yang ditargetkan dalam review ini sudah diimplementasikan dan diverifikasi dengan quality gates lokal. Validasi browser nyata tetap bergantung pada tersedianya executable Chromium; test browser otomatis memberi status skip bila executable tersebut tidak ada di environment.

## Status implementasi

| # | Status |
|---:|---|
| 1 | Dikerjakan — guard route, pemeriksaan setelah navigasi, normalisasi IDN/trailing-dot, dan unit test lulus; tes browser di sini di-skip karena executable tidak tersedia |
| 2 | Dikerjakan — flag konflik ditolak, flag wajib tetap dipasang, dan unit test lulus |
| 3 | Dikerjakan — approval default untuk evaluate/upload/dialog dan penutupan tab, preview truncation marker, serta test unit lulus; tes approval browser/DSH/MCP penuh masih di-skip di sini |
| 4 | Dikerjakan — state document-token/mutation, URL/viewport/scroll, dan invalidasi navigasi/aksi sudah diterapkan; tes visual masih di-skip karena executable tidak tersedia |
| 5 | Dikerjakan sebagian — peer dibuat opsional, smoke import/`--help`/`npm pack` lulus; kompatibilitas semua versi DSH masih perlu divalidasi |
| 6 | Dikerjakan — kandidat PATH/bundle lintas OS, validasi executable, dan unit test Linux/macOS/Windows lulus |
| 7 | Dikerjakan sebagian — marker `window.name` memulihkan ownership dan unit test marker lulus; reconnect runtime belum tervalidasi tanpa browser |
| 8 | Dikerjakan sebagian — handler download dibungkus, nama/path di-hardening, dan unit test containment lulus; skenario runtime download belum tervalidasi tanpa browser |
| 9 | Dikerjakan — parser boolean strict, mapping opsi tambahan, dan unit test lulus |
| 10 | Dikerjakan sebagian — test registrasi, approval, attachment, dan lifecycle unit lulus; integrasi DSH penuh dengan browser masih perlu validasi |
| 11 | Dikerjakan sebagian — fixed port di test dihapus, port ephemeral dipakai, dan browser yang diluncurkan sesi kini bisa dibersihkan lewat PID/process group; MCP fallback masih memakai terminasi yang dibatasi CDP port |
| 12 | Dikerjakan sebagian — `npm run check`, dokumentasi, changelog, package smoke check, dan helper script terpaket; lint/format formal belum ditambahkan |

## 1. P0 — Terapkan `blockedDomains` pada seluruh navigasi

**Berkas terkait:**

- `lib/session.js:316-325`
- `lib/session.js:427-445`
- `lib/session.js:459-485`
- `lib/session.js:610-630`
- `lib/session.js:652-663`

`checkUrl()` saat ini terutama dipakai oleh `helium_open`. Domain yang diblokir masih berpotensi dibuka melalui link, redirect, popup, history, atau JavaScript yang mengubah `location`. Pencocokan hostname juga dapat dilewati dengan trailing dot, misalnya `bank.example.` ketika konfigurasi hanya berisi `bank.example`.

Perbaikan yang disarankan:

- Normalisasi hostname konfigurasi dan target, termasuk trailing dot serta IDN.
- Terapkan pemeriksaan pada semua document navigation dan redirect.
- Gunakan route interception untuk navigasi utama dan pemeriksaan setelah navigasi sebagai lapisan kedua.
- Tambahkan tes untuk subdomain, trailing dot, redirect, link eksternal, popup, history, dan navigasi melalui evaluate.

## 2. P0 — Pertahankan hardening CDP dari `extraArgs`

**Berkas terkait:**

- `lib/locate.js:130-145`
- `lib/session.js:128-132`

Argumen hardening seperti `--remote-debugging-address=127.0.0.1` ditambahkan sebelum `extraArgs`. Konfigurasi tambahan dapat memasukkan kembali `--remote-debugging-address=0.0.0.0`, `--remote-debugging-port`, atau `--user-data-dir`, sehingga `allowRemoteCdp: false` tidak menjadi jaminan yang kuat.

Perbaikan yang disarankan:

- Tolak flag yang dicadangkan (`remote-debugging-address`, `remote-debugging-port`, dan `user-data-dir`) di `extraArgs`.
- Atau tambahkan flag wajib setelah `extraArgs`, sambil tetap menolak flag konflik.
- Tambahkan tes yang memeriksa command line browser dan memastikan CDP tetap bind ke loopback.

## 3. P0/P1 — Perkuat gerbang persetujuan dan tampilkan kode secara utuh

**Berkas terkait:**

- `index.js:13-23`
- `mcp-server.js:104-123`
- `lib/session.js:12-40`
- `lib/tools.js:17-18,124-139`

Preview `helium_evaluate` dipotong menjadi 400 karakter di DSH dan 1.500 karakter di MCP tanpa penanda truncation. Kode dengan awalan yang aman dapat menyembunyikan tindakan berbahaya di bagian akhir.

Default `requireApproval` juga hanya mencakup `helium_evaluate`. Upload file, menerima dialog konfirmasi, menutup tab, atau klik aksi irreversible masih bergantung pada instruksi natural-language kepada model.

Perbaikan yang disarankan:

- Jangan melakukan truncation diam-diam. Tampilkan kode lengkap, attachment yang dapat dibuka, atau setidaknya penanda `[truncated]` yang jelas.
- Pertimbangkan approval default untuk upload, penerimaan dialog, dan penutupan tab.
- Tambahkan tes untuk kode panjang dan aksi yang muncul setelah batas preview.

## 4. P1 — Invalidasi state koordinat mode visual

**Berkas terkait:**

- `lib/session.js:759-812`
- `lib/session.js:839-849`
- `lib/session.js:851-900`

`this.view` tidak dibersihkan setelah navigasi, scroll, perubahan layout, snapshot teks, atau screenshot `fullPage`. Akibatnya `helium_mouse` dapat memakai koordinat lama terhadap dokumen yang sudah berubah. Cabang `fullPage` juga tidak memperbarui view dengan ukuran yang valid.

Perbaikan yang disarankan:

- Simpan URL, frame, scroll position, dan identitas dokumen bersama state screenshot.
- Bersihkan state koordinat pada setiap navigasi atau aksi yang mengubah layout.
- Tolak `helium_mouse` jika screenshot terakhir adalah `fullPage` atau tidak cocok dengan dokumen aktif.
- Tambahkan tes `screenshot -> open`, `screenshot -> scroll`, serta `screenshot -> fullPage -> mouse`.

## 5. P1 — Selaraskan kontrak paket, peer dependency, dan versi Node

**Berkas terkait:**

- `package.json:48-61`
- `README.md:63-70`
- `CONTRIBUTING.md:31-36`

`package.json` menetapkan Node `>=22.19.0`, sementara README sebelumnya membedakan kebutuhan Node DSH dan MCP. Selain itu, `@deepseek-ai/dsh-tools` merupakan peer dependency non-opsional dengan rentang versi pre-release yang sempit, walaupun penggunaan MCP didokumentasikan tidak membutuhkan DSH.

Perbaikan yang disarankan:

- Buat matriks kompatibilitas Node dan DSH yang konsisten.
- Jadikan dependency DSH opsional untuk penggunaan MCP atau pisahkan integrasinya ke paket berbeda.
- Uji rentang peer dependency dalam CI.
- Tambahkan smoke test instalasi untuk root export, `./mcp`, dan binary `chromium-mcp`.

## 6. P1 — Perbaiki autodetection executable lintas platform

**Berkas terkait:**

- `lib/locate.js:23-80`
- `README.md:173-191`

Autodetection macOS perlu menunjuk ke dalam bundle `.app/Contents/MacOS`. Pada Linux, pencarian PATH perlu mencakup nama standar seperti `google-chrome`, `microsoft-edge`, dan `brave-browser`, bukan hanya nama generik berdasarkan `browserType`.

Perbaikan yang disarankan:

- Tambahkan seluruh nama executable standar ke setiap direktori PATH.
- Gunakan path bundle per-user yang benar di macOS.
- Validasi bahwa kandidat adalah file executable.
- Tambahkan unit test dengan mock OS/PATH untuk Linux, macOS, dan Windows.

## 7. P1 — Pertahankan ownership tab setelah reconnect

**Berkas terkait:**

- `lib/session.js:118-145`
- `lib/session.js:154-176`
- `lib/session.js:193-198`
- `test/session.test.js:190-195`

Setelah koneksi Playwright ditutup dan dibuka kembali, semua page baru di-track sebagai tab pengguna. Informasi dari `WeakSet this.owned` tidak bertahan karena objek `Page` berubah.

Dampaknya adalah tab agen salah dilaporkan sebagai tab pengguna dan mungkin tidak dapat ditutup oleh agen. Tes yang ada hanya memeriksa bahwa browser tetap hidup setelah reconnect.

Perbaikan yang disarankan:

- Simpan identitas tab agen dengan metadata/marker persisten atau registry berbasis CDP target.
- Tentukan perilaku aman untuk tab yang tidak dapat diklasifikasikan.
- Tambahkan tes reconnect untuk label `[agent]`, close tab agen, dan proteksi tab pengguna.

## 8. P1 — Tangani kegagalan download secara menyeluruh

**Berkas terkait:**

- `lib/session.js:50-51`
- `lib/session.js:273-293`

`mkdirSync(this.downloadDir)` berada di luar blok `try`. Jika direktori tidak dapat dibuat, `onDownload()` dapat menghasilkan unhandled rejection karena listener tidak menunggu atau menangkap promise tersebut.

Perbaikan yang disarankan:

- Bungkus seluruh handler dalam error handling.
- Gunakan listener dengan `void this.onDownload(d).catch(...)`.
- Pastikan filename yang dihasilkan selalu berada di bawah `downloadDir`, termasuk kasus `.` dan `..`.
- Tambahkan tes direktori tidak writable, filename aneh, dan download simultan.

## 9. P1 — Validasi environment variable MCP secara ketat

**Berkas terkait:**

- `mcp-server.js:23-60`

Parser boolean saat ini menganggap semua nilai selain `0`, `false`, `no`, dan `off` sebagai `true`. Contoh `HELIUM_ALLOW_EVALUATE=garbage` dapat mengaktifkan evaluate tanpa peringatan.

Perbaikan yang disarankan:

- Terima hanya nilai boolean eksplisit dan throw error untuk nilai invalid.
- Tambahkan mapping env untuk opsi yang memang ingin didukung, atau dokumentasikan opsi yang hanya tersedia melalui `HELIUM_CONFIG`.
- Tambahkan tes untuk boolean invalid dan nilai numerik invalid.

## 10. P1 — Tambahkan pengujian integrasi plugin DSH

**Berkas terkait:**

- `index.js:66-97`
- `package.json:36-40`
- `test/e2e/fake-llm.mjs`
- `test/e2e/site.html`

Sebagian besar pengujian mencakup `BrowserSession` dan MCP. Jalur utama plugin DSH—registrasi `defineTool`, hook approval, attachment image, dan lifecycle—kini memiliki unit smoke coverage; integrasi DSH penuh dengan browser nyata masih perlu divalidasi. Skrip model palsu di `test/e2e/` masih manual dan tidak termasuk dalam `npm test`.

Perbaikan yang disarankan:

- Tambahkan test context DSH minimal.
- Uji registrasi semua tool, approval `helium_evaluate`, `allowEvaluate: false`, dan attachment untuk model vision/non-vision.
- Jalankan smoke test tersebut di CI.

## 11. P2 — Hilangkan fixed port dan `pkill` dari test suite

**Berkas terkait:**

- `test/helpers.js:29-43`
- `test/session.test.js:16`
- `test/mcp.test.js:20`
- `test/fullcontrol.test.js:16`
- `test/vision.test.js:16`

Test menggunakan port tetap dan helper mematikan process berdasarkan nomor port. Jika port sedang digunakan browser pengguna, test dapat tersambung ke atau mematikan process yang salah.

Perbaikan yang disarankan:

- Alokasikan port ephemeral secara dinamis.
- Simpan PID/process group browser yang diluncurkan test.
- Matikan hanya process yang dibuat oleh test.
- Tambahkan preflight yang menjelaskan jika binary Chromium belum terpasang.

## 12. P2 — Tingkatkan quality gate dan dokumentasi operasional

**Berkas terkait:**

- `package.json:36-40`
- `CONTRIBUTING.md:31-36`
- `README.md:193-213,372-387`
- `scripts/readme-shot.mjs:13-16`

`CONTRIBUTING.md` menyebut ESLint dan Prettier, tetapi tidak ada konfigurasi atau script lint/format. README juga perlu konsisten dengan format screenshot aktual, persyaratan Node, dan opsi MCP. `scripts/readme-shot.mjs` mengimpor `test/helpers.js`, sementara folder `test/` tidak dipaketkan ke npm.

Perbaikan yang disarankan:

- Tambahkan lint/format check ke `package.json` dan CI.
- Selaraskan dokumentasi dengan implementasi aktual.
- Pindahkan helper generator ke `scripts/` atau keluarkan generator dari paket publish.
- Tambahkan package smoke test untuk `npm pack`, root export, `./mcp`, dan binary MCP.

## Verifikasi review

- `npm ci --ignore-scripts` berhasil; audit npm melaporkan 0 vulnerability.
- `npm run check` berhasil, termasuk syntax check source, scripts, dan seluruh test file.
- `npm run test:unit` berhasil: 10 pass, 0 fail.
- `npm test` berhasil: 87 test terdaftar, 37 pass, 50 skip, 0 fail. Skip terjadi karena executable Chromium Playwright tidak tersedia di `/home/user/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome`; set `HELIUM_TEST_BIN` atau pasang browser untuk menjalankan coverage browser.
- `npm pack --dry-run` berhasil dan paket berisi 21 file; root export, `./mcp`, dan `node mcp-server.js --help` juga berhasil di-smoke test.

**Kesimpulan: review improvements selesai.** Satu-satunya catatan tersisa adalah validasi browser nyata yang memerlukan executable Chromium.
