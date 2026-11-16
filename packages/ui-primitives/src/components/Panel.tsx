import { forwardRef } from "react";
import type { HTMLAttributes, ReactNode } from "react";
import { cx } from "../cx";

export interface PanelProps extends Omit<HTMLAttributes<HTMLElement>, "title"> {
  /** Optional header title; renders the header bar when provided. */
  title?: ReactNode;
  /** Optional actions shown on the right of the header. */
  actions?: ReactNode;
  /** Wrap children in a padded body region (default true). */
  padded?: boolean;
}

/** Panel — dashboard surface, radius 12, with optional title/actions header. */
export const Panel = forwardRef<HTMLElement, PanelProps>(
  ({ title, actions, padded = true, className, children, ...rest }, ref) => (
    <section ref={ref} className={cx("ax-panel", className)} {...rest}>
      {(title || actions) && (
        <header className="ax-panel__header">
          {title ? <h3 className="ax-panel__title">{title}</h3> : <span />}
          {actions && <div className="ax-panel__actions">{actions}</div>}
        </header>
      )}
      {padded ? <div className="ax-panel__body">{children}</div> : children}
    </section>
  )
);
Panel.displayName = "Panel";
