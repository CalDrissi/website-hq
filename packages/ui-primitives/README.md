# @website-hq/ui-primitives

Base React/Astro primitive components for Website HQ — **Button, Card, Badge,
Panel, Table, Tabs, Input** — styled purely from the **Astryx Neutral** design
tokens (light mode, Figtree, near-black primary, radii 6 / 10 / 12).

They are plain React components (render fine as Astro islands) with no runtime
dependencies beyond React. All styling lives in two CSS files; components only
emit `ax-*` class names.

## Install / use

```ts
// Load the token contract once, then the primitives styles.
import "@website-hq/ui-primitives/tokens.stub.css"; // ⚠️ stub — see "Token contract"
import "@website-hq/ui-primitives/styles.css";

import { Button, Badge, Panel, Tabs, Table, Tr, Th, Td, Input } from "@website-hq/ui-primitives";
```

```tsx
<Panel title="Deploys" actions={<Button size="sm">Refresh</Button>}>
  <Table hover>
    <thead><tr><Th>Site</Th><Th>Status</Th></tr></thead>
    <tbody>
      <Tr selected><Td>acme.dev</Td><Td><Badge tone="success">live</Badge></Td></Tr>
      <Tr><Td>beta.dev</Td><Td><Badge tone="error">failed</Badge></Td></Tr>
    </tbody>
  </Table>
</Panel>
```

## Components

| Component | Key props |
| --- | --- |
| `Button` | `variant` `default\|primary\|ghost\|danger`, `size` `sm\|md` |
| `Card` / `CardBody` | `interactive` (hover lift) |
| `Badge` | `tone` `neutral\|success\|error\|warning\|info`, `variant` `soft\|solid`, `pill` |
| `Panel` | `title`, `actions`, `padded` |
| `Table` + `Tr`/`Th`/`Td` | `Table.hover`, `Tr.selected` |
| `Tabs` | `items`, controlled `value`+`onChange` or uncontrolled `defaultValue` |
| `Input` | `label`, `hint`, `invalid` |

## Token contract

Every rule in `styles/primitives.css` references **only** `--ax-*` custom
properties — never a hardcoded color, radius, or shadow. The full list is the
`:root` block in `styles/tokens.stub.css`, lifted verbatim from the authoritative
mockup (`website-hq/nimbalyst-local/mockups/hq-dashboard.mockup.html`).

> **`tokens.stub.css` is a temporary stand-in.** It exists only so the primitives
> render while the `@website-hq/design-tokens` package (branch `agent/design-tokens`)
> is not yet merged. When design-tokens ships the real Astryx Neutral stylesheet
> using the same `--ax-*` names, swap the import — **no component changes needed**:
>
> ```diff
> - import "@website-hq/ui-primitives/tokens.stub.css";
> + import "@website-hq/design-tokens/astryx-neutral.css";
> ```

## Status / blockers

- Built against a **local token stub** because `agent/design-tokens` and
  `agent/app-infra` are not merged yet (both branches are still bare scaffolds).
- No app scaffold is required to consume this package — it is self-contained.
