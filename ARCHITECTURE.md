# Imhotep OS — Architecture

This document describes what is **actually implemented** in the repository and
separates it from earlier design ideas that are not built yet.

## 1. Stack (implemented)

| Layer | Technology |
| --- | --- |
| Desktop shell | Electron 43 (`electron/main.cjs`, CommonJS) |
| Renderer | React 18 + TypeScript 7 (strict) + Vite 6 |
| Styling | Tailwind CSS v4 |
| Editor | Monaco Editor (`@monaco-editor/react`) |
| Terminal | xterm.js + node-pty |
| File watching | chokidar |
| Packaging | electron-builder (NSIS, Windows) |
| Quality gates | `tsc --noEmit`, ESLint 10 (Electron main/preload + tests), `node --test` |

## 2. Process model

```
Renderer (React, src/)
   |  window.electronAPI (contextBridge, electron/preload.cjs)
   |  ipcRenderer.invoke / send
   v
Main process (electron/main.cjs)
   |-- lib/security.cjs    trusted sender check + URL/path/HTML helpers
   |-- ipc/fs.cjs          files, dirs, search/replace, chokidar watcher
   |-- ipc/git.cjs         git via execFile (argv arrays), shell.openExternal
   |-- ipc/terminal.cjs    node-pty terminal listeners
   |-- ipc/ts-watcher.cjs  background `tsc --noEmit --watch`
   |-- ipc/os-agent.cjs    screen capture, mouse/keyboard, confirmed shell
   |-- ipc/secrets.cjs     safeStorage-encrypted API key vault
   |-- ipc/plugins.cjs     plugin store with hash-bound user approval
   |-- ipc/chat.cjs        <project>/.imhotep/chat.json
   |-- ipc/auth.cjs        optional Google OAuth (127.0.0.1:8440)
   |-- ipc/system.cjs      local model server boot, system specs
   |-- ipc/window.cjs      window controls, hardened preview window
   |-- run-studio.cjs      project detection, dashboard + run servers
   v
Local HTTP servers (loopback only): Run Studio dashboard, simulator static
server, OAuth callback server
```

### IPC security model

- `electron/main.cjs` calls `trustWebContents(win.webContents)` only for
  windows it creates itself. The splash window and preview window are never
  trusted.
- Every handler is registered through `registerHandle` / `registerListener`
  from `electron/lib/security.cjs`. They reject calls unless the sender is a
  trusted `webContents` **and** the call originates from its main frame
  (`senderFrame` matches `mainFrame`), so iframes and `<webview>` contents
  cannot call privileged IPC.
- The main window uses `contextIsolation: true`, `nodeIntegration: false`,
  `sandbox: true`. `will-navigate` and `setWindowOpenHandler` keep navigation
  inside the app bundle and send external http(s) links to the system browser.
- `will-attach-webview` strips any preload from embedded webviews and forces
  sandboxing.

### Secrets

`ipc/secrets.cjs` stores `openRouterKey` and `googleKey` in
`<userData>/secrets.json` as `safeStorage.encryptString(...)` base64 blobs.
`safeStorage` maps to Windows DPAPI, macOS Keychain, or Linux libsecret.
The renderer hydrates keys once on startup (`getSecrets`), keeps them in
memory, and migrates legacy `localStorage` keys (`imhotep_or_key`,
`imhotep_google_api_key`) into the vault before removing them. Browser-only
previews (no `electronAPI`) still fall back to `localStorage`.

### Run Studio and local servers

`electron/run-studio.cjs` contains `detectProjectType`, the dashboard HTML
generator, the simulator static server, and the `serve-folder` handler:

- The run server binds to loopback. Each `serve-folder` session generates a
  random 24-byte `apiToken`; all `/__api/*` requests must present it, and the
  `Host` header must be a loopback host (blocks CSRF and DNS rebinding).
- `/__api/run` only accepts `__OPEN_SIMULATOR__` or a command that
  `detectProjectType(currentRunFolder).commands` reports for that project.
- Static file paths pass through `resolveWithin`, which rejects traversal
  outside the served root. Folder names/paths embedded in the dashboard are
  HTML-escaped; the token is embedded with `serializeForScript`.
- The detached preview window only accepts loopback http(s) URLs and runs
  sandboxed without a preload.

### OS Agent

- `take-screenshot` uses `desktopCapturer`.
- `os-action` accepts only `mouse_move`, `left_click`, `right_click`,
  `type_text`, and `press_key`. Coordinates and text are validated and passed
  to a static PowerShell script via base64-encoded environment variables; no
  user/AI string is interpolated into script code. `type_text` uses the
  clipboard and restores its previous contents.
- `run-shell` shows a confirmation dialog with the exact command before
  running, with a timeout and an output size cap.

### Git

All git IPC handlers use `execFile('git', [...args])` with argument arrays and
`validateSafePath` on the working directory. Branch names are restricted to
`^[A-Za-z0-9._/-]{1,200}$` and may not start with `-`. `git-log` clamps its
limit to 1–500. This removes the previous shell-string interpolation.

### Plugins

Plugins live in `<userData>/plugins/<name>.js`. Names must match
`^[A-Za-z0-9 _-]{1,64}$`. `plugin-load-all` hashes each file (SHA-256) and
compares it with `<userData>/plugin-approvals.json`; unknown or modified files
trigger a Block/Allow dialog. Plugin code still executes in the renderer page,
so the approval prompt is the security boundary (there is no sandbox VM).

### Sign-in

- Default: local profile. The renderer stores `{ name, email, method: "local" }`
  in `localStorage` (`imhotep_profile`) and sets `imhotep_google_auth`. No
  password is requested; this is an on-device profile, not authentication.
- Optional: Google OAuth. `ipc/auth.cjs` has no hardcoded client ID. It reads
  `GOOGLE_CLIENT_ID`, then `<userData>/config.json`, then `./config.json`
  (`googleClientId`). Without configuration it returns a clear error. The
  implicit-flow token is exchanged for the user profile at Google's userinfo
  endpoint and the result page HTML-escapes user data.

## 3. Quality gates

- `tsconfig.json`: strict TypeScript for `src/`.
- `eslint.config.mjs`: recommended rules for `electron/**/*.cjs` and
  `tests/**/*.cjs`. Note: `@typescript-eslint/parser` currently refuses to load
  under TypeScript 7, so TSX files are gated by `tsc` rather than ESLint.
- `tests/security.test.cjs` (`node --test`): URL allowlists, loopback check,
  path traversal, HTML/script escaping, trusted-sender logic, OS Agent action
  validation and key translation.
- `tests/ipc.integration.test.cjs` (`node --test`): registers every IPC module
  against an in-memory fake Electron and exercises real files, a real git
  repository, the secrets vault and the Run Studio HTTP server (token auth,
  command allowlist, traversal, DNS-rebinding Host check, SSE stream).
- `tests/e2e.electron.cjs` (`npm run test:e2e`, after `npm run build`): launches
  the real Electron binary with an isolated `IMHOTEP_USER_DATA_DIR`, drives the
  built app over the Chrome DevTools Protocol, verifies the login flow, IPC
  round-trips, Run Studio and renderer health, and saves screenshots to
  `<temp>/opencode/e2e-*.png`.
- `npm run verify` runs typecheck + lint + tests (unit + integration).

## 4. Planned but NOT implemented

These appeared in earlier planning documents and should not be assumed:

- Rust/Tauri v2 shell (the app is Electron; Tauri was only a prototype idea).
- Python/FastAPI local gateway.
- SQLite database and time-travel checkpoints.
- Direct AST editing / AST slicing (the agent uses whole-file read/write and
  search/replace tools).
- Vector or semantic RAG (only literal keyword search across files exists).
- Parallel "Medjay Swarm" sub-agents and the "Solve" button in Run Studio.
- Voice engine.
- OS Credential Manager beyond Electron `safeStorage` (which already uses
  DPAPI/Keychain/libsecret under the hood).

## 5. Conventions

- Renderer talks to the OS only through `window.electronAPI`; no Node APIs in
  React code.
- New IPC channels must be added in a module under `electron/ipc/` using
  `registerHandle` or `registerListener`, and the channel exposed in
  `electron/preload.cjs`.
- Never build shell commands or PowerShell by string interpolation; pass
  arguments as arrays or environment variables.
- Keep `BoRooM_BRAIN.md` updated with behaviour changes and locked features.
