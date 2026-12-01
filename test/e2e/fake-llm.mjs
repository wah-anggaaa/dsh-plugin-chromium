// Server model palsu (meniru DeepSeek Messages API) untuk uji end-to-end di DSH tanpa API key.
// Pakai: SITE=http://127.0.0.1:8799/site.html node test/e2e/fake-llm.mjs
// lalu: DEEPSEEK_API_KEY=sk-fake DEEPSEEK_BASE_URL=http://127.0.0.1:8787 dsh --profile headless "tes"
import { createServer } from 'node:http'
const SITE = process.env.SITE
const log = (...a) => console.error('[fake]', ...a)
const textOf = (c) => typeof c === 'string' ? c : (c || []).map((b) => b.text ?? '').join('')
createServer(async (req, res) => {
  let body = ''; for await (const ch of req) body += ch
  if (!req.url.endsWith('/messages')) { res.writeHead(404); return res.end('{}') }
  const j = JSON.parse(body)
  const tools = (j.tools || []).map((t) => t.name)
  const results = j.messages.flatMap((m) => Array.isArray(m.content) ? m.content.filter((b) => b.type === 'tool_result') : [])
  log(req.url, 'tools:', tools.filter((n) => n.startsWith('helium')).join(','), '| total tools', tools.length, '| results', results.length)
  let block
  if (!tools.includes('helium_open')) block = { type: 'text', text: 'ok' }
  else if (results.length === 0) block = { type: 'tool_use', id: 'call_1', name: 'helium_open', input: { url: SITE } }
  else if (process.env.SCENARIO === 'evaluate') {
    // uji gerbang persetujuan: setelah buka situs, minta helium_evaluate lalu laporkan apa yang terjadi
    if (results.length === 1) block = { type: 'tool_use', id: 'call_2', name: 'helium_evaluate', input: { code: 'document.title' } }
    else {
      const t = textOf(results.at(-1).content)
      log('evaluate result:\n' + t)
      block = { type: 'text', text: 'LAPORAN EVALUATE: ' + t.replace(/\s+/g, ' ').slice(0, 300) }
    }
  } else if (results.length === 1) {
    const t = textOf(results[0].content)
    log('tool result 1:\n' + t)
    const ref = Number((t.split('\n').find((l) => l.includes('Cari produk')) || '').match(/^\[(\d+)\]/)?.[1])
    block = { type: 'tool_use', id: 'call_2', name: 'helium_type', input: { ref, text: 'keyboard mekanikal', submit: true } }
  } else {
    const t = textOf(results.at(-1).content)
    log('tool result 2:\n' + t)
    block = { type: 'text', text: 'LAPORAN AGEN: ' + (t.match(/Hasil pencarian: [^\n]*/)?.[0] ?? 'tidak ditemukan') }
  }
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`)
  send('message_start', { message: { id: 'msg', type: 'message', role: 'assistant', model: j.model, content: [], usage: { input_tokens: 10, output_tokens: 0 } } })
  if (block.type === 'text') {
    send('content_block_start', { index: 0, content_block: { type: 'text', text: '' } })
    send('content_block_delta', { index: 0, delta: { type: 'text_delta', text: block.text } })
  } else {
    send('content_block_start', { index: 0, content_block: { type: 'tool_use', id: block.id, name: block.name, input: {} } })
    send('content_block_delta', { index: 0, delta: { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } })
  }
  send('content_block_stop', { index: 0 })
  send('message_delta', { delta: { stop_reason: block.type === 'text' ? 'end_turn' : 'tool_use' }, usage: { output_tokens: 5 } })
  send('message_stop', {})
  res.end()
}).listen(8787, '127.0.0.1', () => log('listening 8787'))
