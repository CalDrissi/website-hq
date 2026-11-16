import { forwardRef } from "react";
import type { HTMLAttributes } from "react";
import { cx } from "../cx";

export type BadgeTone = "neutral" | "success" | "error" | "warning" | "info";
export type BadgeVariant = "soft" | "solid";

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
  /** `soft` = muted bg + status text (default); `solid` = filled. */
  variant?: BadgeVariant;
  /** Fully rounded instead of radius 6. */
  pill?: boolean;
}

/** Badge / pill / tag — status chip styled from status tokens. */
export const Badge = forwardRef<HTMLSpanElement, BadgeProps>(
  (
    { tone = "neutral", variant = "soft", pill = false, className, ...rest },
    ref
  ) => (
    <span
      ref={ref}
      className={cx(
        "ax-badge",
        `ax-badge--${tone}`,
        variant === "solid" && "ax-badge--solid",
        pill && "ax-badge--pill",
        className
      )}
      {...rest}
    />
  )
);
Badge.displayName = "Badge";
