#!/usr/bin/env node
// Coba-coba plugin TANPA DSH: kendalikan Helium dari terminal, persis seperti yang dilakukan AI.
//   npm run try
// Perintah: open <url> | snap | click <ref|teks> | type <ref> <teks> [!] | press <key>
//           scroll [down|up|top|bottom] | back | read [offset] | tabs | tab <id> | shot
//           hover <ref> | drag <dari> <ke> | upload [ref] <file…> | ok [teks] | cancel | dl | eval <js> | quit
import { createInterface } from 'node:readline/promises'
import { HeliumSession } from '../lib/session.js'

const session = new HeliumSession(
  { heliumPath: process.env.HELIUM_PATH || '', cdpUrl: process.env.HELIUM_CDP || 'http://127.0.0.1:9222', vision: true },
  (m) => console.log(`[helium] ${m}`),
)
const rl = createInterface({ input: process.stdin, output: process.stdout })
console.log('Helium playground. Ketik "help" untuk daftar perintah.')

for (;;) {
  const line = (await rl.question('\nhelium> ')).trim()
  if (!line) continue
  const [cmd, ...rest] = line.split(' ')
  const arg = rest.join(' ')
  try {
    let r
    switch (cmd) {
      case 'open': r = await session.open({ url: arg }); break
      case 'snap': r = await session.snapshot({}); break
      case 'click': r = /^\d+$/.test(arg) ? await session.click({ ref: Number(arg) }) : await session.click({ text: arg }); break
      case 'type': {
        const submit = arg.endsWith(' !')
        const [ref, ...words] = (submit ? arg.slice(0, -2) : arg).split(' ')
        r = await session.type({ ref: Number(ref), text: words.join(' '), submit }); break
      }
      case 'press': r = await session.press({ key: arg }); break
      case 'scroll': r = await session.scroll({ direction: arg || 'down' }); break
      case 'back': r = await session.history({ action: 'back' }); break
      case 'read': r = await session.read({ offset: Number(arg) || 0 }); break
      case 'tabs': r = await session.tabs({ action: 'list' }); break
      case 'tab': r = await session.tabs({ action: 'switch', tabId: Number(arg) }); break
      case 'shot': r = await session.screenshot({}); break
      case 'hover': r = await session.hover({ ref: Number(arg) }); break
      case 'drag': r = await session.drag({ fromRef: Number(rest[0]), toRef: Number(rest[1]) }); break
      case 'upload': r = /^\d+$/.test(rest[0]) ? await session.upload({ ref: Number(rest[0]), paths: rest.slice(1) }) : await session.upload({ paths: rest }); break
      case 'ok': r = await session.dialog({ action: 'accept', text: arg || undefined }); break
      case 'cancel': r = await session.dialog({ action: 'dismiss' }); break
      case 'dl': r = await session.downloadsList({ waitSeconds: Number(arg) || 0 }); break
      case 'eval': r = await session.evaluate({ code: arg }); break
      case 'look': r = await session.screenshot({ grid: arg === 'grid' }); break
      case 'mouse': { // mouse click 300 200 | mouse drag 100 100 400 300 | mouse scroll 600
        const [act, ...n] = rest; const v = n.map(Number)
        r = act === 'scroll' ? await session.mouse({ action: 'scroll', deltaY: v[0] })
          : await session.mouse({ action: act, x: v[0], y: v[1], toX: v[2], toY: v[3] }); break
      }
      case 'quit': case 'exit': await session.close(); rl.close(); process.exit(0)
      default:
        console.log('open <url> | snap | click <ref|teks> | type <ref> <teks> [!=Enter] | press <key>\nscroll [down|up|top|bottom] | back | read [offset] | tabs | tab <id> | shot\nhover <ref> | drag <dari> <ke> | upload [ref] <file…> | ok [teks] | cancel | dl [detik] | eval <js>\nlook [grid] | mouse <click|double_click|right_click|move|drag|scroll> x y [toX toY] | quit')
        continue
    }
    console.log(r.text)
  } catch (err) {
    console.log(`ERROR: ${err.message}`)
  }
}
