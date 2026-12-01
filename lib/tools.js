// Definisi tool dalam bentuk objek biasa (belum dibungkus defineTool),
// supaya bisa dites tanpa DSH. index.js yang membungkusnya dengan defineTool.

const OUTPUT = {
  schema: {
    type: 'object',
    additionalProperties: true, // wajib dideklarasikan di dsh-tools 0.2.x
    properties: {
      text: { type: 'string', required: true },
      url: { type: 'string' },
      title: { type: 'string' },
    },
  },
  render: (_args, value) => [{ type: 'text', text: value.text }],
}

const SAFETY = ' Never submit payments, send messages/emails, post publicly, or delete data without explicit confirmation from the user in chat.'

export function createToolSpecs(session) {
  const cfg = session.config
  const spec = (name, description, parameters, execute) => ({
    name,
    description,
    parameters,
    output: OUTPUT,
    timeoutMs: 90_000,
    isConcurrencySafe: () => false, // satu browser = satu aksi pada satu waktu
    execute,
  })

  return [
    spec('helium_open',
      'Open a URL in the user\'s real browser (Helium/Chrome/Edge/Brave, keeps their logins/cookies) and return the page title, numbered interactive elements, and page text. Use this to browse the web.' + SAFETY,
      {
        url: { type: 'string', required: true, description: 'Full URL or domain, e.g. "https://example.com" or "tokopedia.com"' },
        newTab: { type: 'boolean', description: 'Force opening in a new tab. Default: reuse the agent tab.' },
      },
      (a) => session.open(a)),

    spec('helium_snapshot',
      'Re-read the current tab: title, URL, scroll position, numbered interactive elements like [12] button "Search", and optionally the page text. Refs change after every snapshot.',
      {
        includeText: { type: 'boolean', description: 'Include visible page text (default true).' },
      },
      (a) => session.snapshot(a)),

    spec('helium_click',
      'Click an element by its [ref] number from the latest snapshot (preferred), or by its visible text.' + SAFETY,
      {
        ref: { type: 'integer', description: 'Element number from the latest snapshot.' },
        text: { type: 'string', description: 'Visible text of a button/link, used only when ref is not given.' },
        double: { type: 'boolean', description: 'Double-click.' },
        button: { type: 'string', enum: ['left', 'right', 'middle'], description: 'Mouse button (default left; right = context menu).' },
      },
      (a) => session.click(a)),

    spec('helium_hover',
      'Move the mouse over an element by [ref] (opens hover menus/tooltips), then return the updated page.',
      { ref: { type: 'integer', required: true, description: 'Element number from the latest snapshot.' } },
      (a) => session.hover(a)),

    spec('helium_drag',
      'Drag one element onto another (drag-and-drop: kanban cards, sliders, sortable lists, file drop zones that accept elements).',
      {
        fromRef: { type: 'integer', required: true, description: 'Element to drag.' },
        toRef: { type: 'integer', required: true, description: 'Element to drop onto.' },
      },
      (a) => session.drag(a)),

    spec('helium_type',
      'Type into an input/textarea/contenteditable by [ref], or choose an option of a <select> (pass the option label as text). '
      + 'Omit ref to type into whatever is focused (e.g. after clicking a canvas or editor with helium_mouse). Set submit=true to press Enter afterwards.',
      {
        ref: { type: 'integer', description: 'Element number from the latest snapshot. Omit to type into the focused element.' },
        text: { type: 'string', required: true, description: 'Text to type, or option label for a select.' },
        replace: { type: 'boolean', description: 'Clear existing content first (default true).' },
        submit: { type: 'boolean', description: 'Press Enter after typing (default false).' },
      },
      (a) => session.type(a)),

    spec('helium_press',
      'Press a keyboard key or chord on the current tab, e.g. "Enter", "Escape", "Tab", "ArrowDown", "Control+L".',
      { key: { type: 'string', required: true, description: 'Playwright key name, e.g. "Enter" or "Control+A".' } },
      (a) => session.press(a)),

    spec('helium_scroll',
      'Scroll the current tab to reveal more content. Elements marked (offscreen) can usually be clicked without scrolling.',
      {
        direction: { type: 'string', enum: ['down', 'up', 'top', 'bottom'], description: 'Default "down".' },
        amount: { type: 'number', description: 'How many screens to scroll for up/down (default 1).' },
      },
      (a) => session.scroll(a)),

    spec('helium_history',
      'Go back, go forward, or reload the current tab.',
      { action: { type: 'string', enum: ['back', 'forward', 'reload'], required: true } },
      (a) => session.history(a)),

    spec('helium_read',
      'Read the full text of the current page (or of one element by ref) in chunks. Use for long articles; continue with the returned offset.',
      {
        ref: { type: 'integer', description: 'Read only this element.' },
        offset: { type: 'integer', description: 'Character offset to start from (default 0).' },
        maxChars: { type: 'integer', description: 'Chunk size (default 12000).' },
      },
      (a) => session.read(a)),

    spec('helium_wait',
      'Wait until some text appears on the page, or wait a number of seconds (for slow pages/loading spinners).',
      {
        text: { type: 'string', description: 'Text to wait for.' },
        seconds: { type: 'number', description: 'Max seconds to wait (default 5, max 60).' },
      },
      (a) => session.wait(a)),

    spec('helium_tabs',
      'Manage tabs: list all tabs (agent and user tabs), switch control to a tab, open a new empty tab, or close a tab the agent opened.',
      {
        action: { type: 'string', enum: ['list', 'switch', 'new', 'close'], description: 'Default "list".' },
        tabId: { type: 'integer', description: 'Tab number from action=list (for switch/close).' },
      },
      (a) => session.tabs(a)),

    spec('helium_dialog',
      'Answer a JavaScript dialog the page opened (confirm / prompt). The page is frozen until answered. '
      + 'Ask the user first if the dialog confirms something irreversible (delete, pay, send).',
      {
        action: { type: 'string', enum: ['accept', 'dismiss'], required: true, description: 'accept = OK, dismiss = Cancel.' },
        text: { type: 'string', description: 'Text to enter for a prompt() dialog.' },
      },
      (a) => session.dialog(a)),

    spec('helium_upload',
      `Upload local file(s) to the page: pass the [ref] of a file input or upload button, or omit ref if a file picker is already open / the page has exactly one file input. Files must be inside ${session.workDir} (or other configured upload folders); relative paths are resolved there.`,
      {
        paths: { type: 'array', items: { type: 'string' }, required: true, description: 'File paths, e.g. ["foto.jpg"] or ["~/HeliumAgent/cv.pdf"].' },
        ref: { type: 'integer', description: 'File input or upload button from the latest snapshot.' },
      },
      (a) => session.upload(a)),

    spec('helium_downloads',
      `List files downloaded during this session (saved to ${session.downloadDir}). Optionally wait for in-progress downloads to finish.`,
      { waitSeconds: { type: 'number', description: 'Wait up to N seconds for running downloads (default 0, max 120).' } },
      (a) => session.downloadsList(a)),

    spec('helium_screenshot',
      cfg.vision
        ? 'LOOK at the current tab: returns a screenshot image. Numbered boxes on the image are the [ref]s you can use with helium_click/helium_type. '
          + 'Use it for visual questions (layout, design, colors, images), animated/scroll-driven sites, and canvas/WebGL/video content; '
          + 'act on things without a ref with helium_mouse using x,y in this image\'s pixels. Use waitMs to let an animation/transition finish first.'
        : 'Save a screenshot of the current tab and return its file path.',
      {
        fullPage: { type: 'boolean', description: 'Capture the whole scrollable page (not usable for helium_mouse coordinates).' },
        marks: { type: 'boolean', description: 'Draw numbered [ref] boxes (default true).' },
        grid: { type: 'boolean', description: 'Overlay a coordinate grid labelled every 100 image pixels (helps precise helium_mouse clicks).' },
        waitMs: { type: 'number', description: 'Wait this long before capturing (max 10000), e.g. for intro animations.' },
      },
      (a) => session.screenshot(a)),

    ...(cfg.vision ? [spec('helium_mouse',
      'Mouse action at x,y in the pixel space of the LATEST helium_screenshot (top-left = 0,0). For canvas, WebGL/3D scenes, '
      + 'video players, sliders, maps, games and custom widgets that have no [ref]. Returns a fresh screenshot. '
      + 'Prefer helium_click with a ref when the element has one. Actions: click, double_click, right_click, move (hover), '
      + 'drag (x,y → toX,toY), down/up (manual press/release), scroll (deltaY > 0 = down, in image pixels).',
      {
        action: { type: 'string', enum: ['click', 'double_click', 'right_click', 'move', 'drag', 'down', 'up', 'scroll'], required: true, description: 'What to do.' },
        x: { type: 'number', description: 'X in screenshot pixels.' },
        y: { type: 'number', description: 'Y in screenshot pixels.' },
        toX: { type: 'number', description: 'Drag target X.' },
        toY: { type: 'number', description: 'Drag target Y.' },
        deltaX: { type: 'number', description: 'Scroll amount X.' },
        deltaY: { type: 'number', description: 'Scroll amount Y (e.g. 600 = about one screen down).' },
        holdMs: { type: 'number', description: 'Hold the button this long (click/drag), max 5000.' },
        waitMs: { type: 'number', description: 'Wait after the action before the screenshot (default 600, max 10000).' },
      },
      (a) => session.mouse(a))] : []),

    ...(cfg.allowEvaluate ? [spec('helium_evaluate',
      'Run JavaScript in the current tab and return the JSON result. Use only when the other tools cannot do the job '
      + '(e.g. extracting structured data from a big table). Pass an expression, or statements with `return`. '
      + 'The user may be asked to approve each call.',
      { code: { type: 'string', required: true, description: 'e.g. `[...document.querySelectorAll("h2")].map(h => h.innerText)`' } },
      (a) => session.evaluate(a))] : []),
  ]
}
