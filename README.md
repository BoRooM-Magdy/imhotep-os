<div align="center">
  <img src="build/icon.png" alt="Imhotep OS logo" width="112" height="112" />
  <h1>Imhotep OS</h1>
  <p><b>Local-first AI engineering studio for the desktop</b></p>
  <p>
    <img src="https://img.shields.io/badge/Electron-43-47848F?style=flat-square&logo=electron&logoColor=white" alt="Electron" />
    <img src="https://img.shields.io/badge/React-18.3-61DAFB?style=flat-square&logo=react&logoColor=black" alt="React" />
    <img src="https://img.shields.io/badge/Vite-6-646CFF?style=flat-square&logo=vite&logoColor=white" alt="Vite" />
    <img src="https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white" alt="Tailwind CSS" />
  </p>
  <p>
    <a href="https://github.com/BoRooM-Magdy/imhotep-os/releases/latest/download/Imhotep_OS_Setup.exe">
      <img src="https://img.shields.io/badge/Download_for_Windows-Imhotep_OS_Setup.exe_(v1.0.2)-2EA44F?style=for-the-badge&logo=windows&logoColor=white" alt="Download Imhotep OS for Windows" />
    </a>
    <a href="https://github.com/BoRooM-Magdy/imhotep-os/releases/latest">
      <img src="https://img.shields.io/badge/All_Releases-v1.0.2-1F6FEB?style=for-the-badge&logo=github&logoColor=white" alt="All Releases" />
    </a>
  </p>
</div>

## What it is

Imhotep OS is a Windows desktop IDE built on Electron + React. It combines a
Monaco code editor, an integrated terminal, git tools, a local Run Studio with
simulator preview, an AI chat assistant (Gemini, OpenRouter, Ollama, LM Studio),
and a Windows-only "OS Agent" that can capture the screen and drive the mouse
and keyboard.

## Features (as implemented today)

- **Editor:** Monaco (VS Code core) with tabs, file explorer, search and
  replace, project outline, Problems panel, command palette, and background
  `tsc --watch` diagnostics.
- **Terminal:** real PTY (xterm.js + node-pty) on PowerShell (Windows) or bash.
- **Git:** status, log, blame, diff, branches, checkout/create branch, commit,
  push, pull, fetch, init. All commands run through `execFile` argument arrays,
  never through shell string interpolation.
- **Run Studio:** detects the project type (Node/React/Vite, Next, Python,
  Flutter, static sites, etc.), serves a local dashboard, runs whitelisted
  project commands, and previews the result in a simulator panel.
- **AI:** OpenRouter and Google Gemini models plus local Ollama / LM Studio
  discovery. API keys are stored encrypted by the OS (see Security).
- **OS Agent (Windows only):** screenshot capture and a fixed set of mouse and
  keyboard actions (`mouse_move`, `left_click`, `right_click`, `type_text`,
  `press_key`). Shell commands always require an explicit confirmation dialog.
- **Plugins:** local JS plugins stored under `<userData>/plugins`. Every plugin
  (and every change to one) must be approved by the user in a dialog before it
  is handed to the renderer.
- **Sign-in:** a local profile (name or email, no password, stays on device)
  works out of the box. Google OAuth is optional and only enabled when a
  Google OAuth client ID is configured for this install.
- **Project-bound chat history:** stored in `<project>/.imhotep/chat.json`.

## Not implemented yet

The following are design ideas from earlier documents, not shipped features:
direct AST editing, vector/semantic RAG or embeddings, a Python/FastAPI local
gateway, SQLite checkpoints, multi-agent "swarm" orchestration, and a Rust/Tauri
shell. See [ARCHITECTURE.md](ARCHITECTURE.md) for the accurate picture.

## Getting started

Requirements: Node.js 18+ (tested on Node 24), npm, Windows for the OS Agent.

```bash
npm install
npm run verify      # typecheck + lint + tests
```

### Development

```bash
npm run dev         # Vite dev server on http://localhost:5173
```

In a second terminal (PowerShell):

```powershell
$env:NODE_ENV='development'; npm run electron:start
```

### Production build

```bash
npm run build       # renderer bundle into dist/
npm run electron:start
npm run dist        # NSIS installer into release/Imhotep_OS_Setup.exe
```

## Scripts

| Script | Purpose |
| --- | --- |
| `npm run dev` | Vite dev server |
| `npm run build` | Production renderer build |
| `npm run electron:start` | Launch Electron (loads `dist/` unless `NODE_ENV=development`) |
| `npm run typecheck` | `tsc --noEmit` with strict mode |
| `npm run lint` | ESLint for Electron main/preload code and tests |
| `npm test` | `node --test` unit + integration tests (security helpers, IPC handlers with a fake Electron, Run Studio server) |
| `npm run test:e2e` | Launch the built Electron app with an isolated profile and drive it over CDP (requires `npm run build` first) |
| `npm run verify` | typecheck + lint + test |
| `npm run dist` | Build renderer and package the Windows installer |

## Security and privacy

- **API keys** are encrypted with Electron `safeStorage` (Windows DPAPI,
  macOS Keychain, Linux libsecret) and written to `<userData>/secrets.json`.
  The renderer receives them over IPC and keeps them in memory. Legacy
  `localStorage` keys are migrated into the vault on first launch and removed.
  `localStorage` is only used as a fallback when the app runs in a plain browser.
- **IPC hardening:** every handler checks that the call comes from the main
  frame of a trusted Imhotep window. Iframes and embedded webviews are rejected.
- **Window hardening:** navigation away from the app bundle is blocked, new
  windows are denied (http/https links open in the system browser), and the
  preview window only accepts loopback URLs with sandboxing enabled and no
  preload script.
- **Run Studio server:** binds to loopback, requires a per-session random token
  on every `/__api/*` request, rejects non-loopback Host headers, confines
  static files to the served folder, and only runs commands detected for the
  current project.
- **OS Agent:** PowerShell is invoked with a static script and inputs passed
  through base64 environment variables, so user/AI text is never interpolated
  into code. Shell commands prompt the user for approval first.
- **Google OAuth** has no built-in client ID. To enable it, set the
  `GOOGLE_CLIENT_ID` environment variable or create
  `<userData>/config.json` with `{ "googleClientId": "..." }` and register
  `http://127.0.0.1:8440/callback` as an authorized redirect URI.

## Project layout

```
electron/
  main.cjs            app lifecycle + window creation + IPC wiring
  preload.cjs         contextBridge API exposed as window.electronAPI
  run-studio.cjs      project detection, dashboard, run/simulator servers
  lib/security.cjs    trusted-sender checks, URL/path/HTML helpers
  ipc/                one module per IPC domain (fs, git, terminal, ...)
src/
  app/App.tsx         main renderer UI
  app/components/     ModelsHub, SettingsPanel, TerminalPanel, ...
  app/utils/          osAgent tool loop and helpers
tests/                node:test unit tests
```

## License and credits

See [ATTRIBUTIONS.md](ATTRIBUTIONS.md). Built by BoRooM & Imhotep AI.
