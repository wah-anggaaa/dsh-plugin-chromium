// Skema konfigurasi bersama untuk plugin DSH dan MCP server.
import Schema from '@deepseek-ai/schemastery'
import { DEFAULTS } from './session.js'

export const Config = Schema.object({
  cdpUrl: Schema.string().default(DEFAULTS.cdpUrl)
    .description('Browser DevTools endpoint. Keep it on 127.0.0.1.'),
  autoLaunch: Schema.boolean().default(DEFAULTS.autoLaunch)
    .description('Start the browser automatically when the endpoint is not reachable.'),
  browserType: Schema.union(['helium', 'chrome', 'edge', 'brave']).default(DEFAULTS.browserType)
    .description('Which Chromium-based browser to control: helium, chrome, edge, or brave.'),
  browserPath: Schema.string().default(DEFAULTS.browserPath)
    .description('Path to the browser executable. Empty = auto-detect for the chosen browserType.'),
  heliumPath: Schema.string().default(DEFAULTS.heliumPath)
    .description('[deprecated — use browserPath] Path to the Helium executable. Empty = auto-detect. Only used when browserPath is empty.'),
  userDataDir: Schema.string().default(DEFAULTS.userDataDir)
    .description('Browser profile folder used when auto-launching. Empty = ~/.dsh-<browserType>-profile'),
  extraArgs: Schema.array(Schema.string()).default([])
    .description('Extra command-line flags for the browser when auto-launching.'),
  keepActiveInBackground: Schema.boolean().default(DEFAULTS.keepActiveInBackground)
    .description('Launch the browser with flags that stop it from throttling hidden/minimized windows.'),
  openInNewTab: Schema.boolean().default(DEFAULTS.openInNewTab)
    .description('The agent works in its own tab instead of taking over yours.'),
  autoSnapshot: Schema.boolean().default(DEFAULTS.autoSnapshot)
    .description('Return a fresh element list after every action (fewer calls, more tokens).'),
  maxElements: Schema.natural().min(10).max(500).default(DEFAULTS.maxElements),
  maxTextChars: Schema.natural().min(0).max(50000).default(DEFAULTS.maxTextChars),
  actionTimeoutMs: Schema.natural().min(1000).max(60000).default(DEFAULTS.actionTimeoutMs),
  blockedDomains: Schema.array(Schema.string()).default([])
    .description('Domains the agent may never open, e.g. ["klikbca.com"].'),
  allowCloseUserTabs: Schema.boolean().default(DEFAULTS.allowCloseUserTabs),
  allowRemoteCdp: Schema.boolean().default(DEFAULTS.allowRemoteCdp)
    .description('Allow a non-loopback cdpUrl. Dangerous: CDP has no authentication.'),
  workDir: Schema.string().default(DEFAULTS.workDir)
    .description('Agent work folder (uploads are allowed from here). Empty = ~/HeliumAgent'),
  extraUploadDirs: Schema.array(Schema.string()).default([])
    .description('Additional folders the agent may upload files from.'),
  downloadDir: Schema.string().default(DEFAULTS.downloadDir)
    .description('Where downloads are saved. Empty = <workDir>/downloads'),
  screenshotDir: Schema.string().default(DEFAULTS.screenshotDir)
    .description('Where screenshots are saved. Empty = <workDir>/screenshots'),
  dialogPolicy: Schema.union(['ask', 'accept', 'dismiss']).default(DEFAULTS.dialogPolicy)
    .description('confirm/prompt dialogs: ask = the agent decides with the dialog tool; accept/dismiss = automatic.'),
  allowEvaluate: Schema.boolean().default(DEFAULTS.allowEvaluate)
    .description('Offer the evaluate tool (run JavaScript in the page).'),
  vision: Schema.boolean().default(DEFAULTS.vision)
    .description('Vision mode for models that can read images: screenshots are sent to the model and mouse-by-coordinates is enabled.'),
  visionMaxWidth: Schema.natural().min(320).max(2560).default(DEFAULTS.visionMaxWidth)
    .description('Screenshots are scaled down to at most this width (pixels).'),
  visionQuality: Schema.natural().min(30).max(100).default(DEFAULTS.visionQuality)
    .description('JPEG quality of screenshots.'),
  visionMarks: Schema.boolean().default(DEFAULTS.visionMarks)
    .description('Draw numbered [ref] boxes on screenshots.'),
  mouseWaitMs: Schema.natural().max(10000).default(DEFAULTS.mouseWaitMs)
    .description('Wait after mouse-coordinate actions before taking the screenshot (animations).'),
  requireApproval: Schema.array(Schema.string()).default([...DEFAULTS.requireApproval])
    .description('Tools that need approval before every call; helium_tabs requests it only for action=close, e.g. ["helium_evaluate", "helium_upload", "helium_dialog", "helium_tabs"].'),
})
