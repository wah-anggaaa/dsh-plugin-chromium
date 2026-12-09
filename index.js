// dsh-plugin-chromium — biarkan agen DeepSeek Harness browsing memakai browser Chromium milik sendiri
// (Helium, Chrome, Edge, atau Brave — pilih lewat config browserType).
// (Versi MCP untuk aplikasi lain ada di mcp-server.js; keduanya memakai lib/ yang sama.)
import { defineTool } from '@deepseek-ai/dsh-tools'
import { BrowserSession } from './lib/session.js'
import { createToolSpecs } from './lib/tools.js'

export { Config } from './lib/config.js'
export const name = 'helium-browser'
export const inject = ['tools']

/** Teks persetujuan yang ditampilkan ke pengguna (bahasa Inggris wajib, Indonesia tambahan). */
export function approvalPrompt(toolName, args = {}) {
  const clip = (value, limit = 400) => {
    const text = String(value ?? '')
    return text.length > limit ? `${text.slice(0, limit)}\n… [truncated; ${text.length - limit} characters omitted]` : text
  }
  const detail = toolName === 'helium_evaluate' ? clip(args.code)
    : toolName === 'helium_upload' ? clip(Array.isArray(args.paths) ? args.paths.join(', ') : args.paths)
      : clip(JSON.stringify(args))
  return {
    reason: `Browser tool "${toolName}" requires approval: ${detail}`,
    displayReason: {
      en: `The agent wants to use ${toolName} in your browser:\n${detail}`,
      id: `Agen ingin memakai ${toolName} di browser Anda:\n${detail}`,
    },
  }
}

/** Apakah model yang sedang menjalankan agen ini bisa membaca gambar? (undefined = tidak diketahui) */
async function modelSeesImages(ctx, exec) {
  try {
    const agent = exec?.agent
    const llm = ctx.get('llm')
    if (!agent || !llm) return undefined
    const routed = agent.session?.requestHeader?.()?.config
    const provider = routed?.provider ?? agent.options?.provider
    const model = routed?.model ?? agent.options?.model
    if (!provider || !model) return undefined
    const info = await llm.resolveModelInfo(provider, model, exec.signal)
    return info.inputModalities ? info.inputModalities.includes('image') : undefined
  } catch {
    return undefined
  }
}

/**
 * Lampirkan screenshot ke hasil tool sebagai gambar untuk model (sama seperti dsh-cua):
 * simpan ke attachment store DSH, lalu render {type:'image', attachment}.
 */
export async function attachImage(ctx, session, value, exec) {
  const { image, ...rest } = value
  if (!image) return value
  if (!session.config.vision) return rest
  const store = ctx.get('attachments')
  if (!store) return { ...rest, text: `${rest.text}\n(Image not attached: this DSH profile has no attachment store.)` }
  if ((await modelSeesImages(ctx, exec)) === false) {
    return { ...rest, text: `${rest.text}\n(Image not attached: the current model cannot read images. Switch to a vision model, or set vision: false.)` }
  }
  const [ref] = await store.saveImages([{ data: new Uint8Array(Buffer.from(image.data, 'base64')), mediaType: image.mediaType }])
  // DSH bisa memperkecil gambar saat menyimpan → sesuaikan pemetaan koordinat helium_mouse
  if (image.mapped && ref?.width) session.setImageWidth(ref.width)
  let text = rest.text
  if (image.mapped && ref?.width && ref.width !== image.width) {
    text = text.replace(`${image.width}×${image.height} px`, `${ref.width}×${ref.height} px`)
  }
  return { ...rest, text, attachment: ref }
}

export function apply(ctx, config) {
  const logger = ctx.logger?.('helium')
  const session = new BrowserSession(config, (msg) => logger?.info(msg))
  const specs = createToolSpecs(session)

  for (const spec of specs) {
    ctx.tools.register(defineTool({
      ...spec,
      // hasil yang membawa screenshot (helium_screenshot, helium_mouse, aksi di mode visual)
      execute: async (args, exec) => attachImage(ctx, session, await spec.execute(args), exec),
      output: {
        ...spec.output,
        render: (args, value) => value?.attachment
          ? [{ type: 'text', text: value.text }, { type: 'image', attachment: value.attachment }]
          : spec.output.render(args, value),
      },
    }))
  }

  // Gerbang persetujuan resmi DSH: tool di requireApproval selalu menunggu izin Anda.
  // Tanpa kanal approval (mis. headless tanpa UI), DSH otomatis MENOLAK — aman secara default.
  const needsApproval = new Set(session.config.requireApproval)
  if (needsApproval.size) {
    ctx.on('tools/pre-execute', (exec, next) => {
      const tabsClose = exec.name === 'helium_tabs' && exec.arguments?.action === 'close'
      if (!needsApproval.has(exec.name) || (exec.name === 'helium_tabs' && !tabsClose)) return next()
      return { kind: 'ask', ...approvalPrompt(exec.name, exec.arguments) }
    })
  }

  // Saat plugin di-unload/DSH berhenti: putuskan koneksi CDP saja, Helium tetap terbuka.
  ctx.effect(() => () => session.close())
}
