# Astryx Neutral — design tokens

The design-token layer for Website HQ. Owned by the **design-tokens** agent
(`agent/design-tokens`). Every component styles against the `--ax-*` custom
properties defined here — never hard-coded colours, radii, or spacing.

## Files

| File | Purpose |
| --- | --- |
| `astryx-neutral.css` | **The token layer.** `:root` custom properties: neutral colour scale, semantic surface/text colours, near-black accent, status colours, radii (6/10/12), Figtree type scale, spacing, shadows, motion, z-index. Import this everywhere. |
| `astryx-neutral.compat.css` | Optional bridge mapping the mockups' legacy short names (`--bg`, `--panel`, `--blue`, …) onto `--ax-*`. Import only when porting legacy mockup markup. |
| `tokens-preview.html` | Standalone visual reference — open in a browser to see the full palette, radii, type scale, and shadows. |

## Usage

1. Load the Figtree font in the app shell (`app-infra` owns `Base.astro`):

   ```html
   <link rel="preconnect" href="https://fonts.googleapis.com">
   <link href="https://fonts.googleapis.com/css2?family=Figtree:wght@400;500;600;700&display=swap" rel="stylesheet">
   ```

2. Import the token layer once, globally (e.g. in the global stylesheet or at
   the top of `Base.astro`):

   ```css
   @import "./styles/astryx-neutral.css";
   ```

3. Reference tokens in components:

   ```css
   .card {
     background: var(--ax-surface);
     border: 1px solid var(--ax-border);
     border-radius: var(--ax-r-box);
     box-shadow: var(--ax-shadow-low);
     padding: var(--ax-space-16);
   }
   .btn-primary {
     background: var(--ax-accent);
     color: var(--ax-on-accent);
     border-radius: var(--ax-r-el);
   }
   ```

## Design decisions (source of truth: the Astryx Neutral mockups)

- **Light mode, Figtree** font stack; 14px body; h1 24px/700.
- **Near-black primary** (`--ax-accent: #1a1a1a`); blue (`--ax-info`) is reserved
  for links and focus rings, not primary actions.
- **Radii 6 / 10 / 12** → `--ax-r-inner` / `--ax-r-el` / `--ax-r-box`.
- Token layer is **tokens only** — component skins live in the `ui-primitives`
  layer, not here.
