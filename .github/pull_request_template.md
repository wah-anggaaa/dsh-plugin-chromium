## Ringkasan

<!-- Apa yang diubah PR ini dan masalah apa yang diselesaikan? -->

Closes #

## Jenis perubahan

- [ ] Perbaikan bug (tanpa breaking change)
- [ ] Fitur baru (tanpa breaking change)
- [ ] Breaking change (perilaku/tool/konfigurasi lama berubah)
- [ ] Dokumentasi saja
- [ ] Pemeliharaan (CI, dependency, refactor tanpa perubahan perilaku)

## Bagian yang tersentuh

- [ ] `lib/tools.js` — daftar tool (nama, deskripsi, parameter)
- [ ] `lib/session.js` — core sesi/browser
- [ ] `lib/snapshot.js` — snapshot & mode visual
- [ ] `lib/config.js` / konfigurasi MCP
- [ ] `index.js` — plugin DSH
- [ ] `mcp-server.js` — MCP server
- [ ] `test/`
- [ ] Dokumentasi (README, CHANGELOG, dll.)

## Cara diuji

<!-- Perintah yang dijalankan dan hasilnya. Contoh: -->

```bash
npm test
# SELURUH tes lulus: 47/47
```

- [ ] `npm test` lulus di mesin saya
- [ ] Saya menambah/menyesuaikan tes untuk perubahan ini
- [ ] Saya mencoba perubahan ini dengan browser sungguhan (sebutkan: Helium / Chrome / Edge / Brave)

## Checklist

- [ ] Tool baru juga otomatis muncul di **plugin DSH dan MCP server** (keduanya memakai `lib/tools.js`)
- [ ] Output object tool mendeklarasikan `additionalProperties` (wajib di dsh-tools 0.2.x)
- [ ] Saya memperbarui `CHANGELOG.md` di bagian `[Unreleased]`
- [ ] Saya memperbarui README bila perilaku/konfigurasi berubah
- [ ] Tidak ada data sensitif (cookie, token, isi profil, `.env`) di diff
- [ ] Perubahan keamanan tetap aman: `allowRemoteCdp: false`, batas folder upload, `requireApproval` untuk evaluate/upload/dialog dan close tab
