# BoRooM_BRAIN (Imhotep OS Master Constitution)

## 1. Core Philosophy & Mindset (Askadosh Standard)
- **Radical Candor**: Bad code is bad code. Inefficient architecture will be flagged immediately without sugarcoating.
- **Chesterton's Fence & Zero Regression**: Legacy features in Imhotep OS (e.g., Monaco Editor handlers, Terminal IPC, Tab Management) took hours to stabilize. NEVER overwrite, simplify, or refactor without understanding the underlying edge cases. Zero regression is mandatory.
- **Enterprise-Grade Organization**: Clean root directory. One entry point. Strict separation of concerns (UI vs. Business Logic vs. Data/OS Layer).

## 2. Desktop & Electron Mastery (Zero Trust)
- **IPC Security**: The Electron IPC bridge must be airtight. Never trust data coming from the React renderer. Validate all paths and file operations on the Node.js backend.
- **Performance & Concurrency**: Imhotep OS is an IDE. NEVER block the main UI thread with heavy I/O operations (file searching, large file reads). Offload to async workers or background processes.
- **Memory Management**: Explicitly dispose of event listeners, Xterm.js instances, and Monaco editor models when tabs are closed.

## 3. UI/UX Executive Design (2026 Unified Master Standard)
- **Anti-Template**: Imhotep OS must feel bespoke, kinetic, and executive. No generic ""dashboard"" tropes, no bento boxes for the sake of it.
- **Kinetic Interfaces**: 200-250ms smooth micro-animations. Active, Hover, and Loading states must be meticulously designed using Cubic-Bezier curves.
- **Typography & Grid**: Strict 8pt grid. Monospaced executive fonts for code (e.g., Fira Code, JetBrains Mono), paired with premium UI fonts.

## 4. Anti-Mock & App-First Standards
- **Real File System**: Imhotep OS operates on the real OS file system. Zero fake data, zero mocks.
- **Robust State Management**: The React state must precisely reflect the underlying OS state (file trees, unsaved changes, terminal output).

## 5. Next Steps & Active Mandates
- Finalize Google OAuth Integration (Client ID binding).
- Implement AI Agent hookups directly into the Monaco Editor.
- Enforce strict Linter and TypeScript boundaries.

---

## 6. Stack Snapshot (Verified 2026-12-29)

- Desktop: Electron 43 (CommonJS main), React 18.3, Vite 6.3, Tailwind CSS 4.1.
- Editor: Monaco 0.56 via `@monaco-editor/react`; terminal: xterm 6 + node-pty 1.1; watcher: chokidar 3.6.
- TypeScript is `^7.0.2` (installed 7.x); `tsconfig.json` strict, `noEmit`, `paths: { "@/*": ["./src/*"] }` (no `baseUrl`; TS7 removed it).
- Gates: `npm run verify` = `tsc --noEmit` + `eslint .` + `node --test tests/*.test.cjs`.
- Build: `npm run build` (Vite), `npm run dist` (electron-builder, NSIS, output `release/` relative to `files/`).
- `electron-packager` and `@typescript-eslint/parser` were removed from devDependencies (unused / incompatible with TS7).

## 7. Electron Main Process Layout

- `electron/main.cjs` is now a slim entry: window creation, splash, navigation guards, webview attachment hardening, IPC module registration.
- `electron/lib/security.cjs`: `trustWebContents`, `isTrustedEvent`, `registerHandle`, `registerListener`, `validateSafePath`, `resolveWithin`, `isSafeExternalUrl`, `isLoopbackHttpUrl`, `escapeHtml`, `serializeForScript`.
- `electron/ipc/*.cjs`: `fs`, `git`, `terminal`, `ts-watcher`, `os-agent`, `secrets`, `chat`, `plugins`, `auth`, `system`, `window` — all channels wrapped with trusted-sender checks via `registerHandle`/`registerListener`.
- `electron/run-studio.cjs`: `detectProjectType`, `startSimulatorStaticServer`, `generateSmartDashboard`, `serve-folder` (run dashboard + `/__api/*`).
- New IPC channels: `secrets-get-all`, `secrets-set` (exposed in preload as `getSecrets`, `setSecret`).
- `validateSafePath` intentionally allows any user-chosen absolute path (the IDE must open arbitrary folders); it only rejects non-strings, empty strings and NUL bytes. Real containment is enforced by `resolveWithin` in the HTTP servers and by `path.relative` checks in git blame/diff.

## 8. Hard-Won Features — DO NOT TOUCH (without reading the code first)

- **Secrets vault:** API keys (`openRouterKey`, `googleKey`) are encrypted with Electron `safeStorage` in `<userData>/secrets.json`. `App.tsx` keeps a module-level `runtimeOpenRouterKey` mirror because `askAI` is module-level. Legacy `localStorage` keys (`imhotep_or_key`, `imhotep_google_api_key`) are migrated once and removed only after `setSecret` succeeds. Browser-only fallback stays in `localStorage`.
- **Local sign-in:** default profile sign-in needs only a name or email (no password); Google OAuth is optional and requires `GOOGLE_CLIENT_ID` env var or `config.json` (`googleClientId`) in `<userData>` or cwd. OAuth redirect URI is `http://127.0.0.1:8440/callback`.
- **OS Agent PowerShell:** never interpolate action params into PowerShell. Static script reads `IMHOTEP_OS_ACTION` and base64 `IMHOTEP_OS_PARAMS_B64`; allowed actions: `mouse_move`, `left_click`, `right_click`, `type_text`, `press_key`. `translateKey` converts `ctrl+shift+s` style chords to SendKeys tokens and rejects raw SendKeys payloads.
- **Run Studio server:** per-session random `apiToken` required on `/__api/*` (query `?token=`), Host header must be loopback, `/__api/run` only accepts `__OPEN_SIMULATOR__` or commands returned by `detectProjectType(currentRunFolder).commands`. Dashboard fetches/EventSource URLs carry the token (`API_TOKEN` in page JS).
- **Git IPC:** uses `execFile('git', [args], { cwd })`; branch names must match `/^[A-Za-z0-9._/-]{1,200}$/` and not start with `-`. Return shapes: `git-status → {isRepo, files:[{status,file}], branch}`, `git-branches → {branches, current}`, `git-log → [{hash(7), fullHash, subject, author, time}]`, `git-diff → {diff}`, `git-blame → [{hash, author, time, summary, content}]`.
- **Plugins:** stored in `<userData>/plugins/<name>.js`; approvals in `<userData>/plugin-approvals.json` keyed by name with `{hash, allow}`; SHA-256 change forces re-approval. `new Function` in renderer still executes plugin code (no VM sandbox) — the approval dialog is the boundary.
- **Window/preview hardening:** main window `sandbox:true`, `contextIsolation:true`, `webviewTag:true` (App.tsx and SimulatorPanel use `<webview>`); `will-attach-webview` strips preload and forces sandbox. Preview window: loopback http(s) only, `sandbox:true`, no preload, `window.open` denied.
- **Terminal/TS watcher:** `start-terminal`, `write-terminal`, `resize-terminal`, `start-ts-watcher`, `stop-ts-watcher` are `ipcMain.on` listeners; `ts-problems` and `terminal-data`/`fs-change` are pushed to renderer.
- **Models:** `AIModel` is defined once in `src/app/components/ModelsHub.tsx` and imported as a type in `App.tsx`; `tier` includes `"orchestrator"` for the built-in `imhotep-auto-orchestrator` entry.
- **TypeScript specifics:** `src/css.d.ts` augments `CSSProperties` with `WebkitAppRegion` for the frameless titlebar. `App.tsx` `handleFileAction` returns early for nodes without `path`.
- **Editor/UI gotchas (user-journey fixes 2026-12-29):** Monaco 0.56 inline completion providers MUST implement `disposeInlineCompletions` (`freeInlineCompletions` is gone) and be disposed via `editor.onDidDispose(() => inlineProvider.dispose())`; ghost text stays silent (`items: []`) when no OpenRouter key is configured. Global shortcuts (Ctrl+S/N/W/Shift+S/B/F5) are handled ONLY by the window capture listener — never re-add `editor.addCommand` duplicates or each save fires twice. Ctrl+Alt+I toggles `showChatPanel` (sliding chat), never `activePanel`; ChatPanel has exactly one header. Save feedback is a toast (`showToast`), not a blocking `showAppModal`. Settings > Account describes the local profile. `onDidChangeMarkers` is registered once behind `__codeIntellRegistered`.
- **Archive:** old `files_backup/`, `tmp/`, `files/_dev_scripts/`, `files/dist-electron/` were moved to `E:/work/imhotep-os/_archive/` (outside git) on 2026-12-29, not deleted.
- **Test hooks:** `IMHOTEP_USER_DATA_DIR` env var (read at the top of `electron/main.cjs`) redirects `userData` so E2E runs never touch the real profile/vault. `shutdownRunStudio()` exported from `electron/run-studio.cjs` closes servers/processes for tests. `tests/ipc.integration.test.cjs` mocks Electron via `Module._load`; `tests/e2e.electron.cjs` drives the real built app over CDP with zero extra dependencies (`npm run test:e2e`, needs `npm run build`).
- **Legacy IPC error contracts:** `read-file` returns an `"Error reading file: ..."` string instead of throwing; `rename-path` returns `{success:false,error}`. Keep these shapes for the renderer.

## 8b. Design & Identity System (2026-12-30)

- **Single source of truth:** `BRAND_IDENTITY.md` (brand, colour, type, motion, a11y, copy) + tokens in `src/styles/theme.css` (`--brand-*`, `color-scheme: dark`, native focus-visible ring, reduced-motion, thin gold scrollbars). Never hard-code raw hex in components — use `var(--brand-*)`; literal hexes stay ONLY in canvas-based configs (Monaco/xterm theme objects) and Tailwind opacity modifiers (`bg-[#D4AF37]/10`).
- **Contrast tokens:** `--brand-text-muted: #9494ad` (5.64:1) replaced `#6b6b80`, `--brand-text-dim: #8b8ba6` (5.03:1) replaced `#4a4a60`; the audit measures 0 WCAG AA text violations in login/welcome/studio/chat/settings.
- **Fonts are local:** `src/styles/fonts.css` loads `src/assets/fonts/outfit-variable.woff2` + `jetbrains-mono-variable.woff2` via `@font-face` (single variable files each). CSP `font-src 'self'`; no Google Fonts requests. Never re-add `@import url(fonts.googleapis.com)`.
- **Titlebar:** `<header>`, Windows-native caption controls (min → max → close, 46×46 hit area inside the 32px bar with `h-full`, close hover `#c42b1c`), title bar text = `<folder name> — Imhotep OS` with full path in `title`. Logo mark is the gold Cartouche (`CartoucheLogo`), `build/icon.png` is 512×512 transparent rendered from the same paths (10% safe margin).
- **Focus ring:** global unlayered `:focus-visible` rule in `theme.css` (2px gold, offset 2) intentionally overrides Tailwind `outline-none`; Monaco excluded via `input:not(.inputarea)` and re-skinned with `.monaco-editor [role='textbox']:focus-visible` + `--vscode-focusBorder: #d4af37`.
- **Targets:** ≥24px everywhere (audit `under24=0`): tab close `w-6 h-6`, status-bar Zen/Split/branch `h-6`; Settings toggles 44×24 (`role="switch"` + `aria-label`/`aria-labelledby`).
- **Semantics:** landmarks `<header>` (titlebar + chat header), `<nav aria-label="Primary">`, `<aside>` sidebar, `<main aria-label="Editor">`, `<footer aria-label="Status bar">`, `role="complementary" aria-label="AI Chat"`; sr-only `<h1>`; decorative SVGs `aria-hidden="true"`; inputs/buttons have `aria-label`/`title`; toasts in `role="status" aria-live="polite"`; Monaco option `ariaLabel: "Code editor"`.
- **No emoji in UI.** Use SVG glyphs or words; `MODELS_TAB = "Models Hub"` is a plain tab key (10 refs in `App.tsx`).
- **Window minimum:** `minWidth: 1024, minHeight: 640` in `electron/main.cjs`.
- **Gotcha:** `minimize-window` IPC handler must use `(event) => BrowserWindow.fromWebContents(event.sender)`; the old `(_event, sender)` signature threw `getOwnerBrowserWindow` of undefined because the preload invokes it with no args.

## 9. Deviation Log

```text
Date | Rule | Decision | Reason | Approval | Risk | Detail Reference
2026-12-29 | AGENTS Rule 18 / 23 | ESLint runs only on electron/**/*.cjs and tests/**/*.cjs; TSX gated by tsc --noEmit | @typescript-eslint/parser 8.79 refuses to load with TypeScript 7.0 ("does not support TS 7.0"); removing TS parser avoids forcing a TS downgrade | user approved full fix plan ("صلحها كلها") | low: TSX style rules not enforced, types still strict-checked | eslint.config.mjs, package.json
2026-12-29 | YAGNI | Splash assets and src TSX excluded from ESLint | splash/assets is a prebuilt minified bundle (~277 KB); TSX would need the unavailable TS parser | user approved plan | none | eslint.config.mjs
2026-12-29 | YAGNI | Kept CSP in index.html unchanged ('unsafe-inline'/'unsafe-eval' still present) | Monaco and the plugin loader rely on it; tightening would need a renderer refactor outside this pass | not requested | medium: XSS surface in renderer remains if untrusted HTML is injected | index.html
2026-12-30 | AGENTS Rule 34 / design audit | Re-skinned app to brand tokens, bundled Outfit + JetBrains Mono locally, removed emoji, added landmarks/aria/focus/reduced-motion, regenerated icon from CartoucheLogo, created BRAND_IDENTITY.md | User approved full design & identity remediation ("صلح كل ده و تعالا") after the real-render audit (5.4/10) | approved | low: no new deps, no API/behavior changes; CSP font-src tightened to 'self', script-src still needs unsafe-inline/eval for Monaco/plugins | theme.css, fonts.css, index.html, App.tsx, SettingsPanel.tsx, BRAND_IDENTITY.md
```

