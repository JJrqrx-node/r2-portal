# R2DEX Brand Kit

Institutional dark aesthetic inspired by Bloomberg Terminal and dYdX. Designed for a serious decentralized exchange: dense data, sharp corners, restrained color, mono numerals.

## Voice

Confident, measured, technical. Never hype. Never emoji. State facts, show data, let the interface do the talking.

- Use: "Built for the R-Squared network." "Trade RQRX, RQETH, RQUSD, RQBTC."
- Avoid: superlatives, exclamation marks, generic crypto hype.

## Color System

The interface is near-black neutrals with a single emerald accent and two semantic data colors (bid green, ask red). Everything else stays muted so price action is the only thing that moves the eye.

### Surfaces (deepest → highest elevation)

| Token             | Hex       | Use                                       |
| ----------------- | --------- | ----------------------------------------- |
| `bg.base`         | `#08090c` | App background, the deepest layer         |
| `bg.panel`        | `#0e1014` | Cards, panels, header                     |
| `bg.elevated`     | `#14171c` | Active rows, focused inputs, raised tiles |
| `bg.border`       | `#1f242c` | Default dividers                          |
| `bg.borderStrong` | `#2a313b` | Emphasized borders, hover edges           |

### Text

| Token            | Hex       | Use                                |
| ---------------- | --------- | ---------------------------------- |
| `text.primary`   | `#e6e8ec` | Headings, primary readable text    |
| `text.secondary` | `#9aa3b2` | Labels, supporting text            |
| `text.muted`     | `#6a7280` | Captions, placeholders, tertiary   |
| `text.faint`     | `#454c57` | Disabled, very tertiary            |

### Accent — Emerald

A single primary accent. Used sparingly: active tab underline, primary CTA, focus ring, key brand mark.

| Token                 | Hex       | Use                          |
| --------------------- | --------- | ---------------------------- |
| `accent.primary`      | `#10b981` | Brand emerald                |
| `accent.primaryHover` | `#34d399` | Hover state                  |
| `accent.primaryDark`  | `#047857` | Active / pressed             |
| `accent.primarySoft`  | `#10b9811a` | 10% emerald tint (backgrounds) |

### Data semantics

| Token          | Hex       | Use                       |
| -------------- | --------- | ------------------------- |
| `accent.bid`   | `#22c55e` | Buy side, positive change |
| `accent.ask`   | `#ef4444` | Sell side, negative change |
| `accent.neutral` | `#9aa3b2` | Unchanged                 |
| `accent.warn`  | `#f59e0b` | Warnings, alpha labels    |

### Contrast targets

All text/background combinations must meet WCAG AA — body 4.5:1, large text 3:1.
- `text.primary` on `bg.base` → 15.2:1
- `text.secondary` on `bg.panel` → 6.4:1
- `accent.primary` on `bg.panel` → 5.1:1

## Typography

Two faces. Inter for everything UI, JetBrains Mono for every number on the screen.

### Faces

- **Inter** — UI text, headings, labels. Weights 400 / 500 / 600 / 700.
- **JetBrains Mono** — All numerals (prices, sizes, balances, addresses, hashes). Weight 400 / 500.

Both loaded via Google Fonts with `display=swap`. System sans fallback only on failure.

### Scale

| Role           | Size  | Weight | Tracking | Use                          |
| -------------- | ----- | ------ | -------- | ---------------------------- |
| Display        | 28px  | 600    | -0.01em  | Modal titles, hero values    |
| Title          | 18px  | 600    | -0.005em | Panel headers                |
| Body           | 14px  | 400    | 0        | Default UI text              |
| Label          | 11px  | 500    | 0.06em   | Section labels (UPPERCASE)   |
| Caption        | 10px  | 500    | 0.04em   | Tertiary captions            |
| Mono / numeric | 13px  | 400    | 0        | Order book, prices, balances |

### Numeric rules

Always set numeric values with `font-variant-numeric: tabular-nums lining-nums`. Disable contextual alternates (`calt 0`). Numbers align in columns and never shift width.

## Geometry

- **Radius scale**: 2px (small chips, badges), 4px (inputs, buttons, panels), 6px (modals). Sharp by default — institutional UIs do not use pill shapes.
- **Border weight**: 1px on `bg.border`. Never use shadows for elevation — change surface tone instead.
- **Spacing scale**: 4 / 8 / 12 / 16 / 24 / 32 / 48 px.
- **Layout density**: vertical rhythm 32px between sections, 12px inside panels, 8px between rows.

## Components

### Header

- 56px tall, `bg.panel` with 1px bottom border.
- Logo lockup: SVG wordmark, 24px tall.
- Tabs: 13px medium weight, 24px gap, 2px emerald underline on active.

### Buttons

- Primary: emerald background, `bg.base` text, 4px radius, 36px tall, 14px medium.
- Secondary: `bg.elevated` background, `text.primary`, 1px `bg.border`.
- Hover lifts surface one step (panel → elevated). Active recedes one.

### Inputs

- 36px tall, `bg.elevated` background, 1px `bg.border`.
- Focus: 1px `accent.primary` border + 2px emerald glow ring (`box-shadow: 0 0 0 2px accent.primarySoft`).
- Monospace for numeric inputs.

### Panels / Cards

- `bg.panel` with 1px `bg.border`, 4px radius, no shadow.
- Header strip: 11px uppercase label in `text.secondary`, 12px padding, 1px bottom border.

### Order book / data tables

- Row height 22px, 13px mono font.
- Bid/ask rows have a 4-12% horizontal depth fill (the row tints toward `accent.bid` or `accent.ask` based on cumulative size).
- Zebra striping off — depth fill provides the contrast.

## Motion

- Default transition: 120ms ease-out for color/border, 160ms for surface changes.
- No bouncy easings. No "swoosh" effects. Information appears, it does not perform.
- Respect `prefers-reduced-motion` — disable all non-essential motion.

## Wordmark

The R2DEX wordmark is the only logo. No icon mark, no separate emblem. The mark is a typographic lockup:

- "R2" set in Inter 700, optical-tuned letterspacing, with the "2" raised as superscript-style.
- "DEX" in Inter 500 at 70% the cap height of "R2", separated by a 4px emerald keyline.
- All text in `text.primary` except the keyline in `accent.primary`.

The wordmark only appears in the header, the favicon, and OG share images. It does not repeat inside the app surface.

## Forbidden

- Gradients on UI surfaces. (One subtle gradient is allowed in the favicon only.)
- Drop shadows on cards/buttons.
- Round avatars or pill buttons in trading surfaces.
- Emoji anywhere in the product UI.
- Decorative icons that do not encode meaning.
- More than one accent color in any single view.
