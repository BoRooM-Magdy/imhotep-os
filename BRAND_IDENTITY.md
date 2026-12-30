# IMHOTEP OS — BRAND IDENTITY

> Single source of truth for identity, colour, type, motion, and UI rules.
> Tokens live in `src/styles/theme.css`; fonts are bundled in `src/assets/fonts/`.

## 1. Essence

**Imhotep OS** — *Sovereign AI Engineering Studio*.
A local-first desktop code editor with integrated AI, terminal, Git, and live preview.
The identity borrows from ancient Egyptian architecture (the cartouche, the gold of the
sarcophagus, smoked basalt) and translates it into a quiet, modern developer tool.

- **Voice**: precise, terse, technical. No hype, no emoji in UI.
- **Personality**: calm authority — dark, warm-gold, unhurried.
- **Tagline (single, canonical)**: `Sovereign AI Engineering Studio`.
- **Positioning line**: `LOCAL FIRST — STAYS ON THIS DEVICE`.

## 2. Logo — The Cartouche

- Mark: a vertical **cartouche** ring enclosing a **gold disc** (sun at the top) and
  three stacked **pyramid chevrons** rising from a papyrus base bar.
- Construction: 280×300 viewBox, single weight, solid `#d4af37`.
- Official paths: `CartoucheLogo` in `src/app/App.tsx`, repeated in `index.html`
  (splash) and rendered into `build/icon.png` (512×512, transparent, 10% safe margin).
- **Monochrome test**: passes in one colour on ink; no gradients, no shadows, no containers.
- **Micro test**: legible at 16 px (titlebar uses 20 px; splash 120 px).
- Never place the mark on a turquoise/green disc. The disc in the mark is the gold sun,
  never a separate background.

## 3. Colour — Smoked Basalt & Gold

All colours are CSS custom properties on `:root`, `color-scheme: dark`.
Hex values are **never** hard-coded in components except inside canvas-based engines
(Monaco token themes, xterm theme, chart libraries) which cannot read CSS variables.

| Token | Hex | Role | Contrast on `--brand-ink` |
| :--- | :--- | :--- | :--- |
| `--brand-ink-deep` | `#090a0d` | Titlebar, activity bar, status bar, terminal | — |
| `--brand-ink` | `#0d0e12` | App canvas, editor frame, chat panel | — |
| `--brand-surface` | `#0f1016` | Sidebar, cards, modals, login card | — |
| `--brand-surface-2` | `#161820` | Editor surface, bottom panel, settings rail | — |
| `--brand-surface-3` | `#1a1c24` | Inputs, raised rows, hover | — |
| `--brand-surface-4` | `#181a1f` | Dropdown menus | — |
| `--brand-gold` | `#d4af37` | Primary brand accent, active state, focus ring | 9.17:1 |
| `--brand-gold-strong` | `#e3c356` | Gold hover / emphasis | 10.5:1 |
| `--brand-gold-dim` | `#a8892f` | Quiet gold text | 5.77:1 |
| `--brand-text-strong` | `#f0f0f5` | Headlines, active tab label | 16.2:1 |
| `--brand-text` | `#cccccc` | Body copy | 11.3:1 |
| `--brand-text-soft` | `#c8c8d4` | Labels, menu items | 10.8:1 |
| `--brand-text-muted` | `#9494ad` | Secondary copy (was `#6b6b80`, 3.2:1 FAIL) | 5.64:1 |
| `--brand-text-dim` | `#8b8ba6` | Tertiary text/icons (was `#4a4a60`, 2.2:1 FAIL) | 5.03:1 |
| `--brand-success` | `#00e699` | Success semantics | 8.9:1 |
| `--brand-warning` | `#cca700` | Warning semantics | 7.1:1 |
| `--brand-danger` | `#f48771` | Error semantics | 6.3:1 |

Borders are always a whisper of gold (`rgba(212,175,55,0.15)`) or neutral white at ≤8%.
No electric blue (`#007acc`, `#007fd4`, `#094771`), no purple gradients, no flat VS Code greys.

## 4. Typography

- **Display / UI**: **Outfit** (variable 400–700), bundled locally
  (`src/assets/fonts/outfit-variable.woff2`). Geometric, slightly warm, distinct from
  Inter/Roboto/Poppins defaults.
- **Code / Mono**: **JetBrains Mono** (variable 400–700), bundled locally
  (`src/assets/fonts/jetbrains-mono-variable.woff2`). Monaco editor, terminal, kbd, paths.
- **Arabic fallback**: system stack (`Segoe UI`, `Tahoma`); the UI is English-first and
  the bundled Latin faces never block Arabic fallback.
- **Floor**: no text below **11 px** in the interface. Micro labels use 11 px with
  uppercase + tracking, never 9/10 px.
- **Letter-spacing**: `0.15–0.20em` for uppercase labels and brand wordmark only.
- **Offline-first**: no Google Fonts requests; CSP `font-src 'self'`.

## 5. Layout & Space

- 8 pt-adjacent rhythm: 4 / 8 / 12 / 16 / 24 / 32 / 48.
- Titlebar: 32 px tall, `--brand-ink-deep`, draggable, Windows-native caption controls
  (46×32 px hit area, right-aligned minimize → maximize → close, close hover `#c42b1c`).
- Activity bar: 48 px wide; icon buttons 40×40 px.
- Sidebar: resizable, default ~256 px, surface `--brand-surface`.
- Chat panel: 450 px sliding, `<aside aria-label="AI Chat">`.
- Status bar: 24 px tall, `--brand-ink-deep`, top hairline gold.
- Radius scale: `--radius-sm` 4 px, `--radius-md` 8 px, `--radius-lg` 12 px.
- Main window minimum: **1024 × 640**; the layout is verified at 1280×800 and 1024×640.

## 6. Motion

- Durations: 120 ms (hover/press), 200 ms (state), 300 ms (panel slide).
- Easing: `cubic-bezier(0, 0, 0.2, 1)`.
- Splash: logo pulse + load bar slide, then fade.
- **Reduced motion**: `prefers-reduced-motion: reduce` collapses all animation and
  transitions to ~0 ms (app CSS and splash CSS both honour it).

## 7. Accessibility Contract

- Focus ring: 2 px `--brand-focus` gold outline, 2 px offset, `:focus-visible` only.
  Global rule is unlayered so it beats utility `outline-none`; Monaco's hidden
  `.inputarea` is excluded.
- Pointer targets ≥ 24 × 24 px (WCAG 2.2 SC 2.5.8); primary controls are ≥ 32–40 px.
- Contrast ≥ 4.5:1 for text, ≥ 3:1 for large text and UI boundaries (WCAG 2.2 AA).
- Landmarks: `<header>` titlebar, `<nav aria-label="Primary">` activity bar,
  `<aside>` sidebar, `<main>`/`role="main"` editor, `<footer>` status bar,
  `<div role="complementary" aria-label="AI Chat">` chat.
- One `sr-only <h1>` per view; decorative SVGs are `aria-hidden="true"`;
  icon-only buttons carry `aria-label` + `title`; every input has a label or `aria-label`;
  toasts render in a `role="status" aria-live="polite"` region.
- Native dark widgets via `color-scheme: dark`; thin gold scrollbars app-wide.

## 8. Copy Rules

- Tagline everywhere: **Sovereign AI Engineering Studio**.
- Title bar: `<Folder name> — Imhotep OS` (tooltip shows the full path).
- Breadcrumbs: relative to the opened folder.
- No emoji in UI, labels, menus, or notifications — use SVG glyphs or plain words.
- Settings groups: Text Editor · UI & View · Files · Account.
- Errors: say what happened, why, and what to do next.
