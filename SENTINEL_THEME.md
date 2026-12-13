# SENTINEL Theme

**Theme Name:** `SENTINEL`  
**Base Style:** `base-nova` (Base UI + Tailwind CSS v4 + OKLCH color tokens)  
**Preset Origin:** Customized & renamed from shadcn preset `a2r6bw`  
**Mode:** Dark (`html.dark`, `color-scheme: dark`)

---

## 1. Typography

- **Primary UI Font (`--font-sans` / `--font-heading` / `--font-mono`):** `'Roboto Variable', sans-serif` (bundled via `@fontsource-variable/roboto`, paired with `@fontsource-variable/geist`)
- **Numeric Precision:** `.font-mono-tabular` enforces `font-variant-numeric: tabular-nums` across prices, orderbooks, funding rates, PnL, and position sizing.
- **Heading & Utility Classes:**
  - `.font-sentinel` — primary terminal UI font (`var(--font-sans)`)
  - `.font-sentinel-brand` — brand headers (`var(--font-heading)`, `letter-spacing: 0.01em`)
  - `.font-mono-tabular` — aligned tabular numbers (`font-variant-numeric: tabular-nums`)

---

## 2. OKLCH Color Palette (`:root, .dark`)

| Token | Value | Role |
| --- | --- | --- |
| `--background` | `oklch(0.145 0 0)` | Main terminal canvas (`#0a0a0a`) |
| `--foreground` | `oklch(0.985 0 0)` | Primary crisp white text |
| `--card` | `oklch(0.205 0 0)` | Elevated surface panels & cards |
| `--card-foreground` | `oklch(0.985 0 0)` | Card text |
| `--popover` | `oklch(0.205 0 0)` | Modals, sheets, menus, Vela dialogs |
| `--popover-foreground` | `oklch(0.985 0 0)` | Popover & dialog text |
| `--primary` | `oklch(0.398 0.195 277.366)` | SENTINEL indigo-violet primary action |
| `--primary-foreground` | `oklch(0.962 0.018 272.314)` | Primary button & active pill text |
| `--secondary` | `oklch(0.274 0.006 286.033)` | Secondary controls & chips |
| `--secondary-foreground` | `oklch(0.985 0 0)` | Secondary button text |
| `--muted` | `oklch(0.269 0 0)` | Subdued surfaces & tracks |
| `--muted-foreground` | `oklch(0.708 0 0)` | Secondary labels & metadata |
| `--accent` | `oklch(0.269 0 0)` | Hover & active list item surface |
| `--accent-foreground` | `oklch(0.985 0 0)` | Hover text |
| `--destructive` | `oklch(0.704 0.191 22.216)` | Bearish / close / delete actions |
| `--border` | `oklch(1 0 0 / 10%)` | Hairline 10% white borders |
| `--input` | `oklch(1 0 0 / 15%)` | Form control borders |
| `--ring` | `oklch(0.556 0 0)` | Focus outline ring |
| `--radius` | `0.625rem` | Base corner radius (`10px`) |

### Chart & Sidebar Tokens

- `--chart-1`: `oklch(0.785 0.115 274.713)` (Light indigo accent)
- `--chart-2`: `oklch(0.585 0.233 277.117)` (Bright indigo highlight)
- `--chart-3`: `oklch(0.511 0.262 276.966)` (Mid indigo)
- `--chart-4`: `oklch(0.457 0.24 277.023)` (Deep indigo)
- `--chart-5`: `oklch(0.398 0.195 277.366)` (Primary indigo)
- `--sidebar`: `oklch(0.205 0 0)`
- `--sidebar-foreground`: `oklch(0.985 0 0)`
- `--sidebar-primary`: `oklch(0.585 0.233 277.117)`
- `--sidebar-primary-foreground`: `oklch(0.962 0.018 272.314)`
- `--sidebar-accent`: `oklch(0.269 0 0)`
- `--sidebar-accent-foreground`: `oklch(0.985 0 0)`
- `--sidebar-border`: `oklch(1 0 0 / 10%)`
- `--sidebar-ring`: `oklch(0.556 0 0)`

---

## 3. Chart & Vela Engine Integration

All `@luxalgo/vela` native UI layers (`[data-vela-ui]`, `.vela-ui-layer`, `.vela-dialog`, `.vela-dpop`) bind directly to SENTINEL Theme tokens:

- `--vela-surface`, `--vela-surface-overlay`, `--vela-bg` → `var(--popover)`
- `--vela-surface-elev` → `var(--card)`
- `--vela-surface-sunken` → `var(--background)`
- `--vela-fg`, `--vela-fg-bright` → `var(--foreground)`
- `--vela-fg-muted` → `var(--muted-foreground)`
- `--vela-border` → `var(--border)`
- `--vela-border-strong` → `var(--input)`
- `--vela-accent` → `var(--primary)`
- `--vela-accent-fg` → `var(--primary-foreground)`
- `--vela-font`, `--vela-font-mono` → `var(--font-sans)`

---

## 4. UI Component Library (`@/components/ui/*`)

Configuration is defined in `components.json` (`style: base-nova`, `baseColor: neutral`, `iconLibrary: lucide`, `css: src/index.css`).

Installed SENTINEL UI primitives:
`accordion`, `alert`, `alert-dialog`, `aspect-ratio`, `badge`, `button`, `button-group`, `card`, `checkbox`, `collapsible`, `combobox`, `context-menu`, `dialog`, `empty`, `field`, `input`, `input-group`, `item`, `label`, `native-select`, `progress`, `radio-group`, `resizable`, `scroll-area`, `select`, `separator`, `sheet`, `sidebar`, `skeleton`, `slider`, `switch`, `table`, `tabs`, `textarea`, `toggle`, `toggle-group`, `tooltip`.

---

## 5. Rules for Updating the Theme

1. Use semantic theme tokens (`bg-background`, `bg-card`, `bg-popover`, `text-foreground`, `text-muted-foreground`, `border-border`, `bg-primary`, `text-chart-1..2`) in all React components instead of hardcoded hex backgrounds.
2. Keep `src/index.css` as the single source of truth for CSS variables and `@theme inline` mappings.
3. Preserve `overscroll-contain` and `touch-pan-y` inside `ScrollArea` viewports so mobile bottom sheets and modals remain scrollable.
