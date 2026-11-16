/**
 * @website-hq/ui-primitives — base React/Astro primitives for Website HQ,
 * styled purely from the Astryx Neutral `--ax-*` design tokens.
 *
 * Consumers must load the token stylesheet once (the token contract) and the
 * primitives stylesheet:
 *   import "@website-hq/ui-primitives/tokens.stub.css"; // until design-tokens is merged
 *   import "@website-hq/ui-primitives/styles.css";
 */
export { cx } from "./cx";

export { Button } from "./components/Button";
export type { ButtonProps, ButtonVariant, ButtonSize } from "./components/Button";

export { Card, CardBody } from "./components/Card";
export type { CardProps, CardBodyProps } from "./components/Card";

export { Badge } from "./components/Badge";
export type { BadgeProps, BadgeTone, BadgeVariant } from "./components/Badge";

export { Panel } from "./components/Panel";
export type { PanelProps } from "./components/Panel";

export { Table, Tr, Th, Td } from "./components/Table";
export type {
  TableProps,
  TrProps,
  ThProps,
  TdProps,
} from "./components/Table";

export { Tabs } from "./components/Tabs";
export type { TabsProps, TabItem } from "./components/Tabs";

export { Input } from "./components/Input";
export type { InputProps } from "./components/Input";
